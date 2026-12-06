"""CV draft scoring for the Constellate Complex Figure (CCF-1).

Pipeline (all classical OpenCV / numpy, no learned model):

1. Decode, normalise size, estimate the paper background and binarise the ink.
2. Estimate page rotation from the dominant straight-line orientation (Hough).
3. Register the canonical figure to the ink: initial guesses from projection
   profiles / ink extent, then a coarse-to-fine pattern search over
   (rotation, x-scale, y-scale, translation) minimising a truncated chamfer
   distance between the canonical template and the ink.
4. Warp the ink into a canonical canvas. For each of the 18 elements:
   - exact coverage of the template at its expected place,
   - "anchor" elements that are clearly correct; their ink is set aside so
     other elements cannot borrow it,
   - local search over translation and scale for the best fit of the template
     on the remaining ink,
   - decide present / distorted / misplaced from coverage, per-part coverage,
     best-fit scale, ink precision and displacement; map to 2 / 1 / 0.5 / 0,
   - confidence from the distance of each measurement to its decision
     threshold.
5. Draw an annotated image and assemble the /score response (docs/contracts.md §2).

The engine never sees ground truth. Output is a draft score for clinician review.
"""
from __future__ import annotations

import base64
import io
import math
import time
from dataclasses import dataclass

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

from app.contracts import MAX_TOTAL, RUBRIC_VERSION, SYNTHETIC_NOTICE
from app.scoring import learned
from app.scoring.figure import ELEMENTS, RECT_H, RECT_W, densify

FIGURE_NAME = "Constellate Complex Figure (Rey-Osterrieth-style, original design)"


class BadImage(ValueError):
    """The upload could not be decoded as an image."""


# ------------------------------------------------------------------ tunables
# All distances are in figure units (base rectangle width = 1).
U = 300                      # canonical canvas pixels per figure unit
CAN_X0, CAN_Y0 = -0.40, -0.65
CAN_W, CAN_H = int(1.90 * U), int(1.60 * U)
TOL = 0.035                  # a template point is "covered" if ink lies within TOL
SEARCH_R = 0.24              # local search radius for displaced elements
SEARCH_STEP = 3              # canvas px
SCALES = (0.8, 0.9, 1.0, 1.12, 1.25)
ANCHOR_RECALL = 0.80         # exact coverage needed to anchor an element
PRESENT_RECALL = 0.45        # best-fit coverage needed to call an element present
TIGHT = 0.018                # tight tolerance used to judge shape fidelity at the best fit
PRESENT_PRECISION = 0.35     # the fit must explain at least this share of the strokes it touches
DISTORT_TIGHT = 0.90         # tight best-fit coverage below this -> shape is off
DISTORT_INK_PREC = 0.45      # share of nearby ink lying tightly on the fitted template
DISTORT_PART = 0.70          # any major part covered less than this -> shape is off
DISTORT_SCALE = math.log(1.30)
DISTORT_PRECISION = 0.35     # share of nearby ink explained by the fitted template
MISPLACED_D = 0.090          # best-fit displacement above this -> misplaced
WORK_MAX, WORK_MIN = 1000, 600
NBINS = 8                    # stroke-orientation bins (22.5 deg each); matching allows +/-1 bin


@dataclass
class _Template:
    el: object
    pts: np.ndarray           # (n,2) canvas px, subsampled
    part_ids: np.ndarray      # (n,) which part each point belongs to
    n_parts: int
    major_parts: list
    center: np.ndarray
    obin: np.ndarray          # (n,) stroke-direction bin of each point
    tan: np.ndarray           # (n,2) unit stroke direction of each point (for rotated/stretched fits)


def _to_canvas(p: np.ndarray) -> np.ndarray:
    return (p - np.array([CAN_X0, CAN_Y0])) * U


def _build_templates() -> list[_Template]:
    out = []
    for el in ELEMENTS:
        strokes = el.strokes
        if el.id == "E01":  # treat the four sides as separate parts
            c = strokes[0]
            strokes = [c[i:i + 2] for i in range(4)]
        pts, pid, major, ob, tn = [], [], [], [], []
        for i, s in enumerate(strokes):
            d = densify(s, 2.0 / U)
            pts.append(d)
            pid.append(np.full(len(d), i))
            tang = np.gradient(d, axis=0) if len(d) > 1 else np.array([[1.0, 0.0]])
            ang = np.degrees(np.arctan2(tang[:, 1], tang[:, 0])) % 180
            ob.append(np.floor(ang / (180 / NBINS)).astype(int) % NBINS)
            tn.append(tang / (np.linalg.norm(tang, axis=1, keepdims=True) + 1e-12))
            if np.linalg.norm(np.diff(s, axis=0), axis=1).sum() >= 0.05:
                major.append(i)
        P = _to_canvas(np.vstack(pts))
        ids = np.concatenate(pid)
        obin = np.concatenate(ob)
        tan = np.vstack(tn)
        if len(P) > 220:
            idx = np.linspace(0, len(P) - 1, 220).astype(int)
            P, ids, obin, tan = P[idx], ids[idx], obin[idx], tan[idx]
        out.append(_Template(el, P, ids, len(strokes), major, _to_canvas(el.center), obin, tan))
    return out


TEMPLATES = _build_templates()
TEMPLATE_BY_ID = {T.el.id: T for T in TEMPLATES}

# Registration template: frame elements weighted fully, details lightly.
_REG_PTS, _REG_W = [], []
for _el in ELEMENTS:
    _p = np.vstack([densify(s, 0.01) for s in _el.strokes])
    _REG_PTS.append(_p)
    _REG_W.append(np.full(len(_p), 1.0 if _el.frame else 0.25))
REG_PTS = np.vstack(_REG_PTS)
REG_W = np.concatenate(_REG_W)
FRAME_MASK = np.concatenate([np.full(len(p), e.frame) for p, e in zip(_REG_PTS, ELEMENTS)])
FIG_EXT = (REG_PTS.min(0), REG_PTS.max(0))


# ------------------------------------------------------------------ preprocessing
def _decode(image_bytes: bytes) -> np.ndarray:
    if not image_bytes:
        raise BadImage("Empty image.")
    arr = np.frombuffer(image_bytes, np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_UNCHANGED)
    if img is None:
        raise BadImage("Could not decode the upload as a PNG or JPEG image.")
    if img.dtype != np.uint8:
        img = cv2.convertScaleAbs(img, alpha=255.0 / max(1, int(img.max())))
    if img.ndim == 2:
        return img
    if img.shape[2] == 4:  # composite transparency onto white paper
        a = img[:, :, 3:4].astype(np.float32) / 255.0
        rgb = img[:, :, :3].astype(np.float32) * a + 255 * (1 - a)
        img = rgb.astype(np.uint8)
    return cv2.cvtColor(img[:, :, :3], cv2.COLOR_BGR2GRAY)


def _binarize(gray: np.ndarray):
    h, w = gray.shape
    k = max(15, int(round(min(h, w) / 30)) | 1)
    bg = cv2.morphologyEx(gray, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k)))
    bg = cv2.GaussianBlur(bg, (0, 0), k / 4)
    dark = np.clip(bg.astype(np.float32) - gray.astype(np.float32), 0, None)
    med = float(np.median(dark))
    sigma = 1.4826 * float(np.median(np.abs(dark - med))) + 0.5
    cand = dark[dark > max(5 * sigma, 8)]
    if cand.size < 150:
        return np.zeros_like(gray, np.uint8), 0.0
    ink_level = float(np.percentile(cand, 90))
    thr = max(4 * sigma + 3, 0.33 * ink_level)
    ink = (dark > thr).astype(np.uint8)
    ink = cv2.morphologyEx(ink, cv2.MORPH_CLOSE, np.ones((2, 2), np.uint8))
    n, lab, stats, _ = cv2.connectedComponentsWithStats(ink, connectivity=8)
    min_area = max(8, int(0.00002 * h * w))
    keep = np.zeros(n, bool)
    keep[1:] = stats[1:, cv2.CC_STAT_AREA] >= min_area
    ink = keep[lab].astype(np.uint8)
    return ink, ink_level


def _dominant_angle(ink: np.ndarray) -> float:
    h, w = ink.shape
    lines = cv2.HoughLinesP(ink * 255, 1, np.pi / 360, threshold=40,
                            minLineLength=int(0.07 * max(h, w)), maxLineGap=8)
    if lines is None:
        return 0.0
    l = lines[:, 0, :].astype(np.float64)
    ang = np.degrees(np.arctan2(l[:, 3] - l[:, 1], l[:, 2] - l[:, 0]))
    ang = (ang + 45) % 90 - 45
    length = np.hypot(l[:, 2] - l[:, 0], l[:, 3] - l[:, 1])
    bins = np.arange(-45, 45.5, 0.5)
    hist, _ = np.histogram(ang, bins=bins, weights=length)
    hist = np.concatenate([hist[-12:], hist, hist[:12]])
    hist = np.convolve(hist, np.exp(-np.arange(-8, 9) ** 2 / (2 * 3.0 ** 2)), "same")[12:-12]
    return float(bins[int(np.argmax(hist))] + 0.25)


# ------------------------------------------------------------------ registration
def _xform(params):
    th, lsx, lsy, tx, ty = params
    c, s = math.cos(math.radians(th)), math.sin(math.radians(th))
    A = np.array([[c, -s], [s, c]]) @ np.diag([math.exp(lsx), math.exp(lsy)])
    return A, np.array([tx, ty])


def _chamfer(params, dt, tau, weights):
    A, t = _xform(params)
    p = REG_PTS @ A.T + t
    h, w = dt.shape
    x = np.round(p[:, 0]).astype(int)
    y = np.round(p[:, 1]).astype(int)
    inside = (x >= 0) & (x < w) & (y >= 0) & (y < h)
    d = np.full(len(p), tau)
    d[inside] = np.minimum(dt[y[inside], x[inside]], tau)
    return float((d * weights).sum() / weights.sum())


def _refine(params, dt, scale_px):
    p = np.array(params, float)
    for tau_u, step0 in ((0.12, 1.0), (0.06, 0.5), (0.035, 0.25)):
        tau = tau_u * scale_px
        steps = np.array([2.0, 0.05, 0.05, 0.03 * scale_px, 0.03 * scale_px]) * step0
        best = _chamfer(p, dt, tau, REG_W)
        for _ in range(60):
            improved = False
            for i in range(5):
                for sgn in (1, -1):
                    q = p.copy()
                    q[i] += sgn * steps[i]
                    if abs(q[1] - q[2]) > math.log(1.3) or abs(q[0]) > 25:
                        continue
                    c = _chamfer(q, dt, tau, REG_W)
                    if c < best - 1e-9:
                        best, p, improved = c, q, True
            if not improved:
                steps *= 0.5
                if steps[3] < 0.5:
                    break
    return p, best


def _initial_guesses(ink: np.ndarray, angle: float):
    ys, xs = np.nonzero(ink)
    h, w = ink.shape
    c0 = np.array([w / 2, h / 2])
    a = math.radians(angle)
    R = np.array([[math.cos(a), -math.sin(a)], [math.sin(a), math.cos(a)]])
    pts = np.stack([xs, ys], 1).astype(np.float64)
    rp = (pts - c0) @ R  # rotate by -angle (row vectors times R == R^T applied)
    guesses = []
    # (a) ink extent
    lo = np.percentile(rp, 0.5, axis=0)
    hi = np.percentile(rp, 99.5, axis=0)
    fx0, fy0 = FIG_EXT[0]
    fx1, fy1 = FIG_EXT[1]
    sx = (hi[0] - lo[0]) / (fx1 - fx0)
    sy = (hi[1] - lo[1]) / (fy1 - fy0)
    s = math.sqrt(max(sx * sy, 1e-6))
    guesses.append((s, s, lo - np.array([fx0, fy0]) * s))
    # (b) projection profiles: strongest long horizontal / vertical lines
    span = hi - lo
    bw = max(2.0, span.max() / 250)
    prof = []
    for ax in (0, 1):
        nb = int(span[ax] / bw) + 3
        hist, edges = np.histogram(rp[:, ax], bins=nb, range=(lo[ax] - bw, hi[ax] + bw))
        hist = np.convolve(hist, np.ones(3) / 3, "same")
        pk = [i for i in range(1, nb - 1) if hist[i] >= hist[i - 1] and hist[i] >= hist[i + 1]
              and hist[i] >= 0.45 * hist.max()]
        prof.append([(edges[i] + edges[i + 1]) / 2 for i in pk])
    if len(prof[0]) >= 2 and len(prof[1]) >= 2:
        L, Rr = min(prof[0]), max(prof[0])
        T, B = min(prof[1]), max(prof[1])
        if Rr - L > 0.3 * span[0] and B - T > 0.2 * span[1]:
            sx, sy = (Rr - L) / RECT_W, (B - T) / RECT_H
            if 0.6 < sx / sy < 1.6:
                guesses.append((sx, sy, np.array([L, T])))
    out = []
    cf = np.array([0.5, 0.15])  # figure point kept fixed when trying other sizes
    for sx, sy, off in guesses:
        pivot = off + np.array([sx, sy]) * cf
        for mx, my in ((1, 1), (0.88, 0.88), (1.12, 1.12), (1, 0.85), (1, 1.15)):
            sx2, sy2 = sx * mx, sy * my
            off2 = pivot - np.array([sx2, sy2]) * cf
            # rotated-frame point q maps to image as R q + c0; figure origin at `off2`
            t = R @ off2 + c0
            out.append([angle, math.log(sx2), math.log(sy2), t[0], t[1]])
    return out


def _register(ink: np.ndarray):
    dt = cv2.distanceTransform((1 - ink).astype(np.uint8), cv2.DIST_L2, 3)
    angle = _dominant_angle(ink)
    cands = []
    # The strongest line direction is usually the frame (0 deg), but on some pages the diagonals
    # (about +/-31 deg from the frame) win, so try those offsets and an unrotated guess too.
    angles = []
    for a in (angle, angle - 31.0, angle + 31.0, 0.0):
        if abs(a) <= 20 and all(abs(a - b) > 3 for b in angles):
            angles.append(a)
    for ang in angles:
        for g in _initial_guesses(ink, ang):
            cands.append(g)
    best = None
    for g in cands:
        scale_px = math.exp((g[1] + g[2]) / 2)
        p, cost = _refine(g, dt, scale_px)
        # mild prior towards the canonical proportions when fits are otherwise close
        cost_n = cost / scale_px + 0.012 * abs(p[1] - p[2])
        if best is None or cost_n < best[1]:
            best = (p, cost_n)
    p = best[0]
    A, t = _xform(p)
    scale_px = math.exp((p[1] + p[2]) / 2)
    # frame coverage = share of frame template points with ink nearby
    q = REG_PTS[FRAME_MASK] @ A.T + t
    h, w = ink.shape
    x = np.clip(np.round(q[:, 0]).astype(int), 0, w - 1)
    y = np.clip(np.round(q[:, 1]).astype(int), 0, h - 1)
    inside = (q[:, 0] >= 0) & (q[:, 0] < w) & (q[:, 1] >= 0) & (q[:, 1] < h)
    frame_cov = float(np.mean(inside & (dt[y, x] <= 0.04 * scale_px)))
    return A, t, p, scale_px, frame_cov


# ------------------------------------------------------------------ per-element analysis
def _sample(arr, P, default):
    h, w = arr.shape
    x = np.round(P[..., 0]).astype(int)
    y = np.round(P[..., 1]).astype(int)
    ok = (x >= 0) & (x < w) & (y >= 0) & (y < h)
    out = np.full(P.shape[:-1], default, dtype=arr.dtype)
    out[ok] = arr[y[ok], x[ok]]
    return out


def _apply(v: np.ndarray, mat) -> np.ndarray:
    """Apply an optional 2x2 rotation/stretch to row vectors (identity when mat is None)."""
    return v if mat is None else v @ np.asarray(mat).T


def _band(tpl: _Template, radius_px: float, shift=(0, 0), scale=1.0, mat=None) -> np.ndarray:
    m = np.zeros((CAN_H, CAN_W), np.uint8)
    for s in tpl.el.strokes:
        P = tpl.center + scale * _apply(_to_canvas(s) - tpl.center, mat) + np.array(shift)
        cv2.polylines(m, [np.round(P).astype(np.int32)], False, 1, max(1, int(2 * radius_px)))
    return m


def _orient_dts(K: np.ndarray) -> np.ndarray:
    """Distance-to-ink maps, one per stroke-orientation bin.

    An ink pixel counts for bin b if its local stroke direction is within one
    bin of b, so a template point is only "covered" by ink running roughly the
    same way. Crossing strokes then no longer vouch for each other.
    """
    f = cv2.GaussianBlur(K.astype(np.float32), (0, 0), 1.5)
    gx = cv2.Sobel(f, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(f, cv2.CV_32F, 0, 1, ksize=3)
    jxx = cv2.GaussianBlur(gx * gx, (0, 0), 3)
    jyy = cv2.GaussianBlur(gy * gy, (0, 0), 3)
    jxy = cv2.GaussianBlur(gx * gy, (0, 0), 3)
    grad = 0.5 * np.degrees(np.arctan2(2 * jxy, jxx - jyy))
    b = (np.floor(((grad + 90) % 180) / (180 / NBINS)).astype(int)) % NBINS
    out = np.empty((NBINS,) + K.shape, np.float32)
    Kb = K.astype(bool)
    for k in range(NBINS):
        sel = (b == k) | (b == (k + 1) % NBINS) | (b == (k - 1) % NBINS)
        m = (Kb & sel).astype(np.uint8)
        out[k] = cv2.distanceTransform(1 - m, cv2.DIST_L2, 3)
    return out


def _sample_o(dts: np.ndarray, P: np.ndarray, obin: np.ndarray) -> np.ndarray:
    _, h, w = dts.shape
    x = np.round(P[..., 0]).astype(int)
    y = np.round(P[..., 1]).astype(int)
    ok = (x >= 0) & (x < w) & (y >= 0) & (y < h)
    ob = np.broadcast_to(obin, x.shape)
    out = np.full(x.shape, 1e6, np.float32)
    out[ok] = dts[ob[ok], y[ok], x[ok]]
    return out


def _grid(radius_u: float, step: float = SEARCH_STEP) -> np.ndarray:
    R = radius_u * U
    g = np.arange(-R, R + 1e-9, step)
    D = np.stack(np.meshgrid(g, g), -1).reshape(-1, 2).astype(np.float64)
    return D[np.hypot(D[:, 0], D[:, 1]) <= R + 1e-9]


def _search(T: _Template, dts, shifts, scales, excl=None, tol_u=TOL, center_shift=(0.0, 0.0)):
    tol = tol_u * U
    shifts = shifts + np.asarray(center_shift)
    dn = np.hypot(shifts[:, 0], shifts[:, 1]) / U
    best = None
    rec_at_1 = None
    for s in scales:
        Q = T.center + s * (T.pts - T.center)
        P = Q[None, :, :] + shifts[:, None, :]
        cov = _sample_o(dts, P, T.obin) <= tol
        if excl is not None:
            valid = _sample(excl, P, 0) == 0
        else:
            valid = np.ones_like(cov)
        nv = valid.sum(1)
        rec = np.where(nv >= 0.3 * len(Q), (cov & valid).sum(1) / np.maximum(nv, 1), 0.0)
        obj = rec - 0.4 * dn - 0.25 * abs(math.log(s))
        if s == 1.0:
            rec_at_1 = rec
        i = int(np.argmax(obj))
        if best is None or obj[i] > best["obj"]:
            best = {"obj": float(obj[i]), "recall": float(rec[i]), "shift": shifts[i].copy(),
                    "scale": s, "cov": cov[i], "valid": valid[i]}
    # how well the template fits at its natural size near the chosen spot
    if rec_at_1 is not None:
        close = np.hypot(*(shifts - best["shift"]).T) <= 0.06 * U
        best["recall_s1"] = float(rec_at_1[close].max()) if close.any() else 0.0
    else:
        best["recall_s1"] = best["recall"]
    return best


def _fit_pts(T: _Template, shift, scale, mat=None) -> np.ndarray:
    return T.center + scale * _apply(T.pts - T.center, mat) + np.asarray(shift)


def _component_precision(avail: np.ndarray, T: _Template, shift, scale, mat=None) -> float:
    """Of the ink strokes this fit touches, how much does the fit explain?

    Low when the template only overlaps part of a larger stroke that belongs
    to something else (e.g. a wave template lying on a long straight line).
    """
    tol = TOL * U
    Qf = _fit_pts(T, shift, scale, mat)
    m = 0.22 * U
    x0, y0 = np.floor(Qf.min(0) - m).astype(int)
    x1, y1 = np.ceil(Qf.max(0) + m).astype(int)
    x0, y0, x1, y1 = max(0, x0), max(0, y0), min(CAN_W, x1), min(CAN_H, y1)
    if x1 <= x0 or y1 <= y0:
        return 0.0
    roi = avail[y0:y1, x0:x1]
    band = _band(T, tol + 2, shift, scale, mat)[y0:y1, x0:x1]
    n, lab = cv2.connectedComponents(roi, connectivity=8)
    touched = np.unique(lab[(band > 0) & (roi > 0)])
    touched = touched[touched > 0]
    if len(touched) == 0:
        return 0.0
    sel = np.isin(lab, touched)
    return float((sel & (band > 0)).sum() / max(1, sel.sum()))


def _line_mask(T: _Template, shift=(0.0, 0.0), scale=1.0, mat=None) -> np.ndarray:
    m = np.zeros((CAN_H, CAN_W), np.uint8)
    for st in T.el.strokes:
        P = T.center + scale * _apply(_to_canvas(st) - T.center, mat) + np.asarray(shift)
        cv2.polylines(m, [np.round(P).astype(np.int32)], False, 1, 1)
    return m


def _ink_precision(ink: np.ndarray, T: _Template, shift, scale, d_other=None, mat=None) -> float:
    """Share of the ink near the fitted template that lies tightly on it.

    The complement of coverage: stretched, rotated or over-drawn shapes leave
    ink beside the template even when the template itself is fully covered.
    Ink that is closer to another (anchored) element's template is ignored.
    """
    tol = TOL * U
    Qf = _fit_pts(T, shift, scale, mat)
    m = 2 * tol
    x0, y0 = np.floor(Qf.min(0) - m).astype(int)
    x1, y1 = np.ceil(Qf.max(0) + m).astype(int)
    x0, y0, x1, y1 = max(0, x0), max(0, y0), min(CAN_W, x1), min(CAN_H, y1)
    if x1 <= x0 or y1 <= y0:
        return 1.0
    line = _line_mask(T, shift, scale, mat)
    d = cv2.distanceTransform(1 - line[y0:y1, x0:x1], cv2.DIST_L2, 3)
    near = (ink[y0:y1, x0:x1] > 0) & (d <= m)
    if d_other is not None:
        near &= d < d_other[y0:y1, x0:x1]
    if near.sum() < 10:
        return 1.0
    return float(np.mean(d[near] <= TIGHT * U + 1.5))


def _finish(T: _Template, dts, best, avail, excl, anchored: bool, d_other=None, excl_w=None) -> dict:
    # tight-tolerance refinement around the best coarse fit -> shape fidelity
    fine_shifts = _grid(0.02, 1.0) if T.el.id != "E01" else np.zeros((1, 2))
    fine_scales = [best["scale"] * f for f in ((0.94, 1.0, 1.06) if T.el.id != "E01" else (1.0,))]
    fine = None
    if excl_w is not None:
        # prefer ignoring everything near claimed ink; fall back if that leaves too little to judge
        fine = _search(T, dts, fine_shifts, fine_scales, excl_w, TIGHT, center_shift=best["shift"])
        if fine["valid"].mean() < 0.5:
            fine = None
    if fine is None:
        fine = _search(T, dts, fine_shifts, fine_scales, excl, TIGHT, center_shift=best["shift"])
    part_rec = []
    for pi in T.major_parts:
        sel = (T.part_ids == pi) & fine["valid"]
        if sel.sum() >= 4:
            part_rec.append(float(fine["cov"][sel].mean()))
    min_part = min(part_rec) if part_rec else best["recall"]
    comp = 1.0 if anchored else _component_precision(avail, T, best["shift"], best["scale"])
    ink_prec = _ink_precision(avail, T, fine["shift"], fine["scale"], d_other)
    return {
        "ink_prec": ink_prec,
        "recall": best["recall"],
        "tight": fine["recall"],
        "shift": best["shift"],
        "disp": float(np.hypot(*best["shift"]) / U),
        "scale": best["scale"],
        "scale_gain": best["recall"] - best["recall_s1"],
        "min_part": min_part,
        "precision": comp,
        "anchored": anchored,
        "fit_pts": _fit_pts(T, best["shift"], best["scale"]),
        "obj": best["obj"],
    }


def _is_candidate(best, comp) -> bool:
    return best["recall"] >= PRESENT_RECALL and comp >= PRESENT_PRECISION


# ------------------------------------------------------------------ rescue pass (rotated / stretched)
# Children often copy a small detail turned or squashed. The main search only tries upright templates
# at 0.8-1.25x, so a square drawn at 45 degrees reads as "not found" (0) when it is present but
# distorted (1). Elements the main pass could not place get a second search over rotated and stretched
# templates. A match there always counts as distorted, never accurate, and needs stronger evidence.
def _rot2(deg: float) -> np.ndarray:
    a = math.radians(deg)
    return np.array([[math.cos(a), -math.sin(a)], [math.sin(a), math.cos(a)]])


def _stretch2(axis_deg: float, f: float) -> np.ndarray:
    R = _rot2(axis_deg)
    return R @ np.diag([f, 1.0]) @ R.T


RESCUE_MATS = ([_rot2(a) for a in (-50, -35, -20, 20, 35, 50)]
               + [_stretch2(ax, f) for ax in (0, 45, 90, 135) for f in (0.55, 1.75)])
RESCUE_RECALL = 0.85          # much stronger than PRESENT_RECALL: below this, rescued fits were mostly stray ink
RESCUE_PRECISION = 0.50


def _tf_bins(T: _Template, mat) -> np.ndarray:
    t = T.tan @ np.asarray(mat).T
    ang = np.degrees(np.arctan2(t[:, 1], t[:, 0])) % 180
    return np.floor(ang / (180 / NBINS)).astype(int) % NBINS


def _search_tf(T: _Template, dts, shifts, mats, excl=None, tol_u=TOL, center_shift=(0.0, 0.0)):
    """Like _search, over 2x2 transforms of the template instead of scales."""
    tol = tol_u * U
    shifts = shifts + np.asarray(center_shift)
    dn = np.hypot(shifts[:, 0], shifts[:, 1]) / U
    best = None
    for M in mats:
        Q = _fit_pts(T, (0.0, 0.0), 1.0, M)
        ob = _tf_bins(T, M)
        P = Q[None, :, :] + shifts[:, None, :]
        cov = _sample_o(dts, P, ob) <= tol
        valid = (_sample(excl, P, 0) == 0) if excl is not None else np.ones_like(cov)
        nv = valid.sum(1)
        rec = np.where(nv >= 0.3 * len(Q), (cov & valid).sum(1) / np.maximum(nv, 1), 0.0)
        obj = rec - 0.4 * dn
        i = int(np.argmax(obj))
        if best is None or obj[i] > best["obj"]:
            best = {"obj": float(obj[i]), "recall": float(rec[i]), "shift": shifts[i].copy(), "mat": M,
                    "cov": cov[i], "valid": valid[i]}
    return best


def _rescue(T: _Template, dts, avail, excl):
    """Try rotated/stretched fits for an element the main pass could not place. None if no good fit."""
    if T.el.frame:
        return None
    best = _search_tf(T, dts, _grid(SEARCH_R), RESCUE_MATS, excl)
    if best is None or best["recall"] < RESCUE_RECALL:
        return None
    comp = _component_precision(avail, T, best["shift"], 1.0, best["mat"])
    if comp < RESCUE_PRECISION:
        return None
    fine = _search_tf(T, dts, _grid(0.02, 1.0), [best["mat"]], excl, TIGHT, center_shift=best["shift"])
    part_rec = [float(fine["cov"][(T.part_ids == pi) & fine["valid"]].mean())
                for pi in T.major_parts if ((T.part_ids == pi) & fine["valid"]).sum() >= 4]
    return {
        "ink_prec": _ink_precision(avail, T, fine["shift"], 1.0, None, best["mat"]),
        "recall": best["recall"],
        "tight": fine["recall"],
        "shift": best["shift"],
        "disp": float(np.hypot(*best["shift"]) / U),
        "scale": 1.0,
        "scale_gain": 0.0,
        "min_part": min(part_rec) if part_rec else best["recall"],
        "precision": comp,
        "anchored": False,
        "fit_pts": _fit_pts(T, best["shift"], 1.0, best["mat"]),
        "obj": best["obj"],
        "rescued": True,
        "mat": best["mat"],
    }


def _analyse(K: np.ndarray):
    tol = TOL * U
    dts_all = _orient_dts(K)
    r0 = {T.el.id: float(np.mean(_sample_o(dts_all, T.pts, T.obin) <= tol)) for T in TEMPLATES}
    anchored = {T.el.id for T in TEMPLATES if r0[T.el.id] >= ANCHOR_RECALL or T.el.id == "E01"}
    rm = np.zeros((CAN_H, CAN_W), np.uint8)
    excl = np.zeros((CAN_H, CAN_W), np.uint8)
    excl_w = np.zeros((CAN_H, CAN_W), np.uint8)  # wider: where removed ink could still matter at tight tolerance
    tight = TIGHT * U
    dist_to = {}
    for T in TEMPLATES:
        if T.el.id in anchored:
            rm |= _band(T, tol + 6)
            excl |= _band(T, tol + 2)
            excl_w |= _band(T, tol + 6 + tight)
            dist_to[T.el.id] = cv2.distanceTransform(1 - _line_mask(T), cv2.DIST_L2, 3)

    results = {}
    near = _grid(0.04)
    for T in TEMPLATES:
        if T.el.id in anchored:
            best = _search(T, dts_all, np.zeros((1, 2)) if T.el.id == "E01" else near, (1.0,))
            others = [d for aid, d in dist_to.items() if aid != T.el.id]
            d_other = np.minimum.reduce(others) if others else None
            results[T.el.id] = _finish(T, dts_all, best, K, None, True, d_other)

    # Greedy assignment of the remaining elements: the element that best explains
    # some unclaimed ink takes it; then the others are searched again without it.
    far = _grid(SEARCH_R)
    pending = [T for T in TEMPLATES if T.el.id not in anchored]
    cache = {}
    while pending:
        avail = (K & (1 - rm)).astype(np.uint8)
        dts = _orient_dts(avail)
        for T in pending:
            if T.el.id not in cache:
                b = _search(T, dts, far, SCALES, excl)
                comp = _component_precision(avail, T, b["shift"], b["scale"])
                cache[T.el.id] = (b, comp)
        cands = [T for T in pending if _is_candidate(*cache[T.el.id])]
        if not cands:
            break
        T = max(cands, key=lambda t: cache[t.el.id][0]["obj"])
        b, _ = cache.pop(T.el.id)
        results[T.el.id] = _finish(T, dts, b, avail, excl, False, excl_w=excl_w)
        pending.remove(T)
        claim = _band(T, tol + 6, b["shift"], b["scale"])
        rm |= claim
        excl |= _band(T, tol + 2, b["shift"], b["scale"])
        excl_w |= _band(T, tol + 6 + tight, b["shift"], b["scale"])
        # invalidate cached fits that used the ink just claimed
        for other in list(cache):
            ob, _ = cache[other]
            P = np.round(_fit_pts(TEMPLATE_BY_ID[other], ob["shift"], ob["scale"])).astype(int)
            P[:, 0] = P[:, 0].clip(0, CAN_W - 1)
            P[:, 1] = P[:, 1].clip(0, CAN_H - 1)
            if claim[P[:, 1], P[:, 0]].any():
                del cache[other]
    if pending:
        avail = (K & (1 - rm)).astype(np.uint8)
        dts = _orient_dts(avail)
        # Rescue pass: rotated / stretched fits for elements the upright search could not place.
        found = [(T, r) for T in pending if (r := _rescue(T, dts, avail, excl)) is not None]
        taken = np.zeros((CAN_H, CAN_W), np.uint8)
        for T, r in sorted(found, key=lambda t: -t[1]["recall"]):
            claim = _band(T, tol + 6, r["shift"], 1.0, r["mat"])
            if (claim & taken).sum() > 0.3 * max(1, claim.sum()):
                continue  # mostly the same ink as a stronger rescued fit
            taken |= claim
            results[T.el.id] = r
            pending.remove(T)
        for T in pending:
            b, comp = cache.get(T.el.id) or (None, None)
            if b is None:
                b = _search(T, dts, far, SCALES, excl)
            r = _finish(T, dts, b, avail, excl, False, excl_w=excl_w)
            r["present_override"] = False
            results[T.el.id] = r
    for eid, r in results.items():
        r["r0"] = r0[eid]
    return results


# How often each kind of decision agreed with ground truth on the synthetic development set
# (seeds 9000+, never the evaluation set). Keyed by (score, element found at its own place).
# Confidence = this reliability, nudged by how far the measurements sit from their thresholds.
RELIABILITY = {
    (2, True): 0.96, (2, False): 0.80,
    (1, True): 0.90, (1, False): 0.80,
    (0.5, True): 0.45, (0.5, False): 0.45,
    (0, True): 0.70, (0, False): 0.70,
}


def _soft(m: float) -> float:
    """Map a signed decision margin to a 0.5..0.99 confidence."""
    return float(min(0.99, 0.5 + 0.5 * math.tanh(abs(m))))


def _decide(r: dict) -> dict:
    present_m = min((r["recall"] - PRESENT_RECALL) / 0.12, (r["precision"] - PRESENT_PRECISION) / 0.12)
    if r.get("present_override") is False:
        present_m = min(present_m, -0.5)
    present = present_m > 0
    checks = [
        (r["tight"] - DISTORT_TIGHT) / 0.10,
        (r["min_part"] - DISTORT_PART) / 0.12,
        max((DISTORT_SCALE - abs(math.log(r["scale"]))) / 0.12, (0.12 - r.get("scale_gain", 1.0)) / 0.08),
        (r["precision"] - DISTORT_PRECISION) / 0.12,
        (r["ink_prec"] - DISTORT_INK_PREC) / 0.10,
    ]
    if r.get("rescued"):
        checks.append(-0.5)  # only found turned or squashed: present, but not an accurate copy
    distorted = min(checks) < 0
    distort_m = min(checks)
    misplaced_m = (r["disp"] - MISPLACED_D) / 0.025
    misplaced = misplaced_m > 0
    if not present:
        score, conf = 0, _soft(present_m)
    else:
        if distorted and misplaced:
            score = 0.5
        elif distorted or misplaced:
            score = 1
        else:
            score = 2
        conf = min(_soft(present_m), _soft(distort_m), _soft(misplaced_m))
    reason = None
    if distorted:
        reason = (["coverage", "part", "scale", "precision", "extra", "turned"][int(np.argmin(checks))]
                  if not r.get("rescued") else "turned")
    return {"score": score, "confidence": conf, "present": present, "distorted": distorted,
            "misplaced": misplaced, "reason": reason}


def _direction(shift) -> str:
    dx, dy = shift
    parts = []
    if dy < -0.4 * abs(dx):
        parts.append("higher")
    elif dy > 0.4 * abs(dx):
        parts.append("lower")
    if dx < -0.4 * abs(dy):
        parts.append("further left")
    elif dx > 0.4 * abs(dy):
        parts.append("further right")
    return " and ".join(parts) or "away"


def _note(d: dict, r: dict) -> str:
    if d["score"] == 0:
        return "Not found in the expected area, or not recognisable."
    shape = {
        "coverage": "the shape differs noticeably from the model",
        "part": "part of it appears to be missing or incomplete",
        "scale": "it is drawn noticeably {} than expected".format("larger" if r["scale"] > 1 else "smaller"),
        "precision": "extra or irregular strokes make the shape unclear",
        "extra": "the strokes stray from the expected shape (stretched, tilted or over-drawn)",
        "turned": "it is drawn turned or squashed compared with the model",
    }.get(d["reason"], "")
    where = "it sits {} than expected (about {:.0f}% of the rectangle width off)".format(
        _direction(r["shift"]), 100 * r["disp"])
    if d["score"] == 2:
        return "Present, accurate and correctly placed."
    if d["score"] == 0.5:
        return f"Recognisable, but {shape} and {where}."
    if d["distorted"]:
        return f"Present in the right area, but {shape}."
    return f"Shape looks right, but {where}."


# ------------------------------------------------------------------ annotation
COLORS = {2: (34, 139, 34), 1: (230, 160, 0), 0.5: (230, 100, 20), 0: (200, 30, 30)}
LABELS = {2: "2  accurate", 1: "1  shape or place off", 0.5: "0.5  shape and place off", 0: "0  not found"}


def _font(size):
    try:
        return ImageFont.load_default(size=size)
    except TypeError:  # very old Pillow
        return ImageFont.load_default()


def _annotate(gray: np.ndarray, items: list, total: float) -> str:
    h, w = gray.shape
    f = min(1.0, 900 / max(h, w))
    base = cv2.resize(gray, (int(w * f), int(h * f)), interpolation=cv2.INTER_AREA) if f < 1 else gray
    bh, bw = base.shape
    banner, legend_w = 34, 230
    canvas = Image.new("RGB", (bw + legend_w, bh + banner), (255, 255, 255))
    canvas.paste(Image.fromarray(base).convert("RGB"), (0, banner))
    dr = ImageDraw.Draw(canvas)
    fs, fb = _font(12), _font(15)
    dr.rectangle([0, 0, bw + legend_w, banner], fill=(40, 52, 90))
    dr.text((10, 9), "SYNTHETIC - draft for clinician review", fill=(255, 255, 255), font=fb)
    for it in items:
        x, y, bw_, bh_ = [v * f for v in it["bbox"]]
        if bw_ <= 0 or bh_ <= 0:
            continue
        col = COLORS[it["score"]]
        y += banner
        box = [x, y, x + bw_, y + bh_]
        if it["score"] == 0:
            # dashed outline for "expected here but not found"
            for i in range(int(box[0]), int(box[2]), 8):
                dr.line([i, box[1], min(i + 4, box[2]), box[1]], fill=col, width=2)
                dr.line([i, box[3], min(i + 4, box[2]), box[3]], fill=col, width=2)
            for j in range(int(box[1]), int(box[3]), 8):
                dr.line([box[0], j, box[0], min(j + 4, box[3])], fill=col, width=2)
                dr.line([box[2], j, box[2], min(j + 4, box[3])], fill=col, width=2)
        else:
            dr.rectangle(box, outline=col, width=2)
        label = f"{it['element_id']} {it['score']:g}"
        tw = dr.textlength(label, font=fs)
        dr.rectangle([x, y - 14, x + tw + 4, y], fill=col)
        dr.text((x + 2, y - 14), label, fill=(255, 255, 255), font=fs)
    lx = bw + 12
    ly = banner + 12
    dr.text((lx, ly), "Legend (element score)", fill=(0, 0, 0), font=fb)
    ly += 24
    for s in (2, 1, 0.5, 0):
        dr.rectangle([lx, ly + 2, lx + 14, ly + 14], outline=COLORS[s], width=3)
        dr.text((lx + 20, ly), LABELS[s], fill=(0, 0, 0), font=fs)
        ly += 20
    ly += 10
    dr.text((lx, ly), f"Draft total: {total:g} / {MAX_TOTAL}", fill=(0, 0, 0), font=fb)
    ly += 24
    for line in ("Rubric ccf-1.0 (CCF-1).", "Draft score for clinician", "review. The clinician makes", "the final scoring decision."):
        dr.text((lx, ly), line, fill=(90, 90, 90), font=fs)
        ly += 16
    buf = io.BytesIO()
    canvas.save(buf, format="PNG", optimize=True)
    return base64.b64encode(buf.getvalue()).decode("ascii")


# ------------------------------------------------------------------ public API
def _flag(code, message, severity="warning", **extra):
    return {"code": code, "severity": severity, "message": message, **extra}


def _resolve_model(model):
    """'default' -> the bundled pre-trained model (if present); None/'rules' -> rules only; dict -> that model."""
    if model is None or model == "rules":
        return None
    if model == "default":
        return learned.default_model()
    return model if learned.valid_model(model) else learned.default_model()


def _learned_note(score, d: dict, r: dict) -> str:
    """Note for an element whose learned score differs from the rules' score."""
    if score == 0:
        return "Not found in the expected area, or not recognisable (learned from reviewed examples)."
    if score == 2:
        return "Present, accurate and correctly placed (learned from reviewed examples)."
    if d["present"] and (d["distorted"] or d["misplaced"]):
        return _note({**d, "score": score, "distorted": d["distorted"] or score == 0.5,
                      "misplaced": d["misplaced"] or score == 0.5, "reason": d["reason"] or "coverage"}, r)
    return ("Looks somewhat off compared with reviewed examples; check its shape and placement "
            "(learned from reviewed examples).")


def score_image(image_bytes: bytes, model="default") -> dict:
    """Score one drawing. Returns the /score response body (docs/contracts.md §2).

    model: "default" (bundled pre-trained learned layer), None or "rules" (rule-based only), or a
    learned-model dict (e.g. a clinic's retrained model, see learned.learn).
    Raises BadImage if the bytes are not a decodable image.
    """
    lm = _resolve_model(model)
    t0 = time.perf_counter()
    gray0 = _decode(image_bytes)
    H0, W0 = gray0.shape
    if H0 < 16 or W0 < 16:
        raise BadImage("Image is too small.")
    m = max(H0, W0)
    f = WORK_MAX / m if m > WORK_MAX else (WORK_MIN / m if m < WORK_MIN else 1.0)
    gray = cv2.resize(gray0, (round(W0 * f), round(H0 * f)),
                      interpolation=cv2.INTER_AREA if f < 1 else cv2.INTER_CUBIC) if f != 1 else gray0
    flags = []
    if min(H0, W0) < 300:
        flags.append(_flag("LOW_RESOLUTION", "Image is small; fine details may be missed."))

    ink, ink_level = _binarize(gray)
    ink_frac = float(ink.mean())
    if ink_level and ink_level < 100:
        flags.append(_flag("LOW_CONTRAST", "Faint drawing; scores may be less reliable."))

    figure_found = ink.sum() >= 300 and ink_frac < 0.35
    if figure_found:
        A, t, params, scale_px, frame_cov = _register(ink)
        if frame_cov < 0.35 or scale_px < 60:
            figure_found = False
    if not figure_found:
        flags.append(_flag("NO_FIGURE_FOUND", "Could not find the complex figure in this image."))
        per = [{"element_id": e.id, "name": e.name, "score": 0, "max": 2, "confidence": 0.3,
                "bbox": [0, 0, 0, 0], "note": "No figure found in the image."} for e in ELEMENTS]
        ann = _annotate(gray0, [], 0)
        return _response(per, 0.0, 0.2, flags, ann, t0, (W0, H0), None)

    if abs(params[0]) > 5:
        flags.append(_flag("ROTATED_PAGE", f"Drawing is rotated about {params[0]:.0f} degrees; it was straightened before scoring."))

    # canonical canvas -> work image affine (used with WARP_INVERSE_MAP)
    M = np.hstack([A / U, (A @ np.array([CAN_X0, CAN_Y0]) + t)[:, None]])
    K = cv2.warpAffine(ink * 255, M, (CAN_W, CAN_H), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP)
    K = (K > 50).astype(np.uint8)
    results = _analyse(K)

    def to_orig(P_canvas):
        fig = P_canvas / U + np.array([CAN_X0, CAN_Y0])
        return (fig @ A.T + t) / f

    per, confs = [], []
    frame_factor = 0.6 + 0.4 * min(1.0, frame_cov / 0.8)
    for T in TEMPLATES:
        r = results[T.el.id]
        d = _decide(r)
        pts = r["fit_pts"] if d["present"] else T.pts
        q = to_orig(pts)
        pad = 4
        x0, y0 = np.floor(q.min(0)).astype(int) - pad
        x1, y1 = np.ceil(q.max(0)).astype(int) + pad
        x0, y0 = max(0, int(x0)), max(0, int(y0))
        x1, y1 = min(W0, int(x1)), min(H0, int(y1))
        base = RELIABILITY[(d["score"], bool(r["anchored"]))]
        conf = base * (0.7 + 0.3 * d["confidence"]) * frame_factor
        meas = learned.measurements_from(r)
        score, note, scored_by = d["score"], _note(d, r), "rules"
        if lm is not None:
            ls, p = learned.predict(lm, T.el.id, meas, d["score"])
            # the learned layer's probability is its confidence (calibrated on held-out drawings)
            conf, scored_by = p * frame_factor, "learned"
            if ls != d["score"]:
                score, note = ls, _learned_note(ls, d, r)
        conf = round(conf, 2)
        per.append({
            "element_id": T.el.id, "name": T.el.name, "score": score, "max": 2,
            "confidence": conf, "bbox": [x0, y0, max(0, x1 - x0), max(0, y1 - y0)],
            "note": note,
            "rule_score": d["score"],     # what the rule-based engine alone decided
            "scored_by": scored_by,       # "rules" | "learned"
            "measurements": meas,         # stored with the draft so clinician reviews can retrain the model
        })
        confs.append(conf)

    total = float(sum(p["score"] for p in per))
    # figure partly outside the page?
    corners = to_orig(_to_canvas(np.array([[FIG_EXT[0][0], FIG_EXT[0][1]], [FIG_EXT[1][0], FIG_EXT[1][1]],
                                           [FIG_EXT[0][0], FIG_EXT[1][1]], [FIG_EXT[1][0], FIG_EXT[0][1]]])))
    off_page = np.any(corners < -0.02 * max(W0, H0)) or np.any(corners[:, 0] > W0 * 1.02) or np.any(corners[:, 1] > H0 * 1.02)
    missing = sum(1 for p in per if p["score"] == 0)
    if off_page or missing >= 8:
        flags.append(_flag("PARTIAL_FIGURE",
                           "Part of the figure appears to be missing or outside the image." if off_page
                           else f"{missing} of 18 elements were not found; the drawing may be incomplete."))
    low = [p["element_id"] for p in per if p["confidence"] < 0.6]
    if low:
        flags.append(_flag("ELEMENT_LOW_CONFIDENCE", f"{len(low)} element(s) need a closer look.", "info",
                           element_ids=low))
    overall = float(np.mean(confs)) * (0.9 if any(fl["code"] == "LOW_CONTRAST" for fl in flags) else 1.0)
    ann = _annotate(gray0, per, total)
    return _response(per, total, round(overall, 2), flags, ann, t0, (W0, H0), lm)


def _model_info(lm) -> dict:
    if lm is None:
        return {"kind": "rules", "id": "rules-ccf-1.0"}
    return {"kind": "learned", "id": lm.get("id"), "source": lm.get("source"),
            "trained_on": lm.get("trained_on") or {}}


def _response(per, total, overall, flags, ann, t0, size=None, lm=None) -> dict:
    return {
        "rubric_version": RUBRIC_VERSION,
        "figure": FIGURE_NAME,
        "per_element": per,
        "total_score": total,
        "max_total": MAX_TOTAL,
        "overall_confidence": overall,
        "flags": flags,
        "annotated_image": ann,
        "processing_ms": int((time.perf_counter() - t0) * 1000),
        "image_size": [int(size[0]), int(size[1])] if size else None,  # original upload [w, h]; bbox space
        "model": _model_info(lm),
        "synthetic_notice": SYNTHETIC_NOTICE,
    }
