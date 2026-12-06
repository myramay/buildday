"""Synthetic child-like drawings of the Constellate Complex Figure (CCF-1).

Every drawing comes with ground truth: for each of the 18 elements we choose a
state first and then render it, so the label is known by construction.

    accurate               -> 2
    distorted OR misplaced -> 1
    distorted AND misplaced-> 0.5
    omitted                -> 0

Usage (from scoring-service/):
    python -m synth.generate            # writes synth/eval_set and synth/seed_set
    python -m synth.generate --out DIR --n 40 --seed-base 9000   # extra dev set

`generate_drawing(seed, profile)` is deterministic for a given (seed, profile).
SYNTHETIC DATA ONLY. Not drawn by children; not clinical material.
"""
from __future__ import annotations

import argparse
import io
import json
import math
import os
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.scoring.figure import ELEMENTS, densify  # noqa: E402

SCORE_OF_STATE = {
    "accurate": 2,
    "distorted": 1,
    "misplaced": 1,
    "distorted+misplaced": 0.5,
    "omitted": 0,
}

# Probability of each score per profile: (2, 1, 0.5, 0)
PROFILES: dict[str, dict] = {
    "complete": {"p": (0.88, 0.12, 0.0, 0.0), "faint": False},
    "typical": {"p": (0.55, 0.25, 0.10, 0.10), "faint": False},
    "sparse": {"p": (0.35, 0.15, 0.05, 0.45), "faint": False},
    "distorted": {"p": (0.20, 0.42, 0.28, 0.10), "faint": False},
    "faint": {"p": (0.55, 0.25, 0.10, 0.10), "faint": True},
}

IMG_W, IMG_H = 800, 760
SS = 2  # supersampling factor for anti-aliased rendering

# Per element: which distortions make sense, and which misplacement directions.
DISTORTIONS = {
    "E01": ["corner", "bend", "partial"],
    "E02": ["bend", "partial", "drop_stroke"],
    "E03": ["bend", "partial"],
    "E04": ["bend", "partial"],
    "E05": ["stretch_y", "bend", "drop_stroke_half"],
    "E06": ["stretch", "rotate", "partial"],
    "E07": ["stretch", "partial"],
    "E08": ["stretch", "rotate", "partial"],
    "E09": ["drop_stroke", "rotate", "stretch"],
    "E10": ["flatten", "stretch", "partial"],
    "E11": ["stretch", "blob", "partial"],
    "E12": ["drop_stroke", "rotate", "stretch"],
    "E13": ["stretch", "rotate", "partial"],
    "E14": ["drop_stroke", "stretch", "rotate"],
    "E15": ["drop_stroke", "rotate", "stretch"],
    "E16": ["stretch", "drop_stroke", "rotate"],
    "E17": ["drop_stroke", "rotate", "stretch"],
    "E18": ["drop_stroke", "rotate", "stretch"],
}
MISPLACE_DIRS = {
    "E02": "x",
    "E03": "y",
    "E04": "x",
    "E05": "any",
}


# ---------------------------------------------------------------- helpers
def _rot(a: float) -> np.ndarray:
    return np.array([[math.cos(a), -math.sin(a)], [math.sin(a), math.cos(a)]])


def _about(strokes, center, mat):
    return [(s - center) @ mat.T + center for s in strokes]


def _truncate(stroke: np.ndarray, frac: float, rng) -> np.ndarray:
    d = densify(stroke, 0.004)
    n = max(2, int(len(d) * frac))
    start = 0 if rng.random() < 0.5 else len(d) - n
    return d[start:start + n]


def _bend(stroke: np.ndarray, amount: float, rng) -> np.ndarray:
    d = densify(stroke, 0.004)
    seg = d[-1] - d[0]
    L = np.linalg.norm(seg) + 1e-9
    normal = np.array([-seg[1], seg[0]]) / L
    t = np.linspace(0, 1, len(d))
    peak = rng.uniform(0.35, 0.65)
    bump = np.exp(-((t - peak) ** 2) / (2 * 0.18 ** 2))
    bump -= bump.min()
    bump /= bump.max() + 1e-9
    return d + normal * (amount * rng.choice([-1, 1])) * bump[:, None]


# ---------------------------------------------------------------- per-element transforms
def distort(el, strokes, rng):
    kind = str(rng.choice(DISTORTIONS[el.id]))
    c = el.center
    if kind == "corner":
        # one corner of the rectangle pulled out of place (the sides meeting there slant)
        poly = strokes[0].copy()
        i = int(rng.integers(4))
        a = rng.uniform(0, 2 * math.pi)
        poly[i] += rng.uniform(0.09, 0.13) * np.array([math.cos(a), math.sin(a)])
        if i == 0:
            poly[-1] = poly[0]
        return [poly], kind
    if kind == "bend":
        # bend the longest stroke (or one side of the rectangle)
        out = []
        target = int(rng.integers(len(strokes)))
        for i, s in enumerate(strokes):
            if i == target:
                if len(s) > 2 and el.id == "E01":
                    d = densify(s, 0.004)
                    # bow the top or bottom edge
                    y_edge = 0.0 if rng.random() < 0.5 else 0.6
                    w = np.clip(1 - np.abs(d[:, 0] - 0.5) / 0.5, 0, 1) * (np.abs(d[:, 1] - y_edge) < 1e-6)
                    s = d + np.stack([np.zeros(len(d)), w * rng.choice([-1, 1]) * rng.uniform(0.09, 0.13)], 1)
                else:
                    s = _bend(s, rng.uniform(0.07, 0.11), rng)
            out.append(s)
        return out, kind
    if kind == "partial":
        if el.id == "E01":
            # leave one side mostly undrawn
            d = densify(strokes[0], 0.004)
            side = int(rng.integers(4))
            corners = np.array([[0, 0], [1, 0], [1, 0.6], [0, 0.6], [0, 0]])
            a, b = corners[side], corners[side + 1]
            ab = b - a
            t = ((d - a) @ ab) / (ab @ ab)
            dist = np.linalg.norm(d - (a + np.clip(t, 0, 1)[:, None] * ab), axis=1)
            keep = ~((dist < 1e-6) & (t > 0.15) & (t < 0.95))
            idx = np.where(keep)[0]
            parts = np.split(idx, np.where(np.diff(idx) > 1)[0] + 1)
            return [d[p] for p in parts if len(p) > 1], kind
        longest = max(range(len(strokes)), key=lambda i: len(densify(strokes[i], 0.004)))
        out = [s for s in strokes]
        out[longest] = _truncate(strokes[longest], rng.uniform(0.4, 0.6), rng)
        return out, kind
    if kind in ("drop_stroke", "drop_stroke_half"):
        if len(strokes) > 1:
            i = int(rng.integers(len(strokes)))
            return [s for j, s in enumerate(strokes) if j != i], kind
        s = densify(strokes[0], 0.004)
        h = len(s) // 2
        return [s[:h] if rng.random() < 0.5 else s[h:]], kind
    if kind in ("stretch", "stretch_y"):
        f = rng.uniform(0.45, 0.6) if rng.random() < 0.5 else rng.uniform(1.6, 1.9)
        a = math.pi / 2 if kind == "stretch_y" else rng.uniform(0, math.pi)
        R = _rot(a)
        m = R @ np.diag([1.0, f]) @ R.T
        return _about(strokes, c, m), kind
    if kind == "rotate":
        a = math.radians(rng.choice([-1, 1]) * rng.uniform(35, 60))
        return _about(strokes, c, _rot(a)), kind
    if kind == "flatten":
        out = []
        for s in strokes:
            s = s.copy()
            s[:, 1] = c[1] + (s[:, 1] - c[1]) * 0.1
            out.append(s)
        return out, kind
    if kind == "blob":
        # star drawn as a lumpy circle
        r = 0.05
        a = np.linspace(0, 2 * math.pi, 40)
        rr = r * (1 + 0.15 * np.sin(3 * a + rng.uniform(0, 6)))
        return [np.stack([c[0] + rr * np.cos(a), c[1] + rr * np.sin(a)], 1)], kind
    raise ValueError(kind)


def misplace(el, strokes, rng):
    mode = MISPLACE_DIRS.get(el.id, "any")
    mag = rng.uniform(0.12, 0.19)
    if mode == "x":
        v = np.array([rng.choice([-1, 1]) * mag, 0.0])
    elif mode == "y":
        v = np.array([0.0, rng.choice([-1, 1]) * mag * 0.8])
    else:
        a = rng.uniform(0, 2 * math.pi)
        v = mag * np.array([math.cos(a), math.sin(a)])
    return [s + v for s in strokes], v


def accurate(el, strokes, rng):
    c = el.center
    small = el.kind != "line"
    m = _rot(math.radians(rng.normal(0, 3 if small else 0.8))) * rng.uniform(0.93, 1.07 if small else 1.02)
    t = rng.normal(0, 0.008, 2)
    out = _about(strokes, c, m)
    # corner-level jitter for simple polylines (dense curves get tremor in _wobble instead)
    return [s + (rng.normal(0, 0.006, s.shape) if len(s) <= 6 else 0) + t for s in out]


# ---------------------------------------------------------------- rendering
def _wobble(pts: np.ndarray, rng, amp: float) -> np.ndarray:
    """Hand tremor: smooth random displacement with ~0.05-unit correlation length."""
    d = densify(pts, 0.004)
    if len(d) < 3:
        return d
    pad = 15
    noise = rng.normal(0, 1, (len(d) + 2 * pad, 2))
    kern = np.hanning(25)
    kern /= kern.sum()
    sm = np.stack([np.convolve(noise[:, i], kern, mode="same") for i in range(2)], 1)[pad:-pad]
    sm /= 0.2  # hanning(25) smoothing leaves std ~0.2; normalise to ~1 without per-stroke rescaling
    return d + amp * sm


def _paper(rng, faint: bool) -> np.ndarray:
    base = rng.uniform(236, 250)
    yy, xx = np.mgrid[0:IMG_H, 0:IMG_W].astype(np.float32)
    g = rng.uniform(-6, 6) * (xx / IMG_W - 0.5) + rng.uniform(-6, 6) * (yy / IMG_H - 0.5)
    low = cv2.GaussianBlur(rng.normal(0, 1, (IMG_H // 8, IMG_W // 8)).astype(np.float32), (0, 0), 3)
    low = cv2.resize(low, (IMG_W, IMG_H), interpolation=cv2.INTER_CUBIC) * (4 if faint else 2.5) / (low.std() + 1e-6)
    return base + g + low


def render(element_strokes: dict, rng, faint: bool):
    """Render strokes (figure units) to an 8-bit grayscale page. Returns (img, transform)."""
    theta = math.radians(rng.uniform(-10, 10))
    unit = rng.uniform(380, 450)
    R = _rot(theta) * unit
    fig_c = np.array([0.53, 0.13])
    page_c = np.array([IMG_W / 2 + rng.uniform(-35, 35), IMG_H / 2 + rng.uniform(-30, 30)])
    t = page_c - R @ fig_c

    H, W = IMG_H * SS, IMG_W * SS
    dark = np.zeros((H, W), np.float32)
    for eid, strokes in element_strokes.items():
        level = rng.uniform(45, 85) if faint else rng.uniform(140, 200)
        layer = np.zeros((H, W), np.uint8)
        for s in strokes:
            w = _wobble(s, rng, rng.uniform(0.0025, 0.005))
            px = (w @ R.T + t) * SS
            base_th = rng.uniform(1.6, 3.2) * SS
            # pen pressure varies along the stroke: draw in chunks
            n = len(px)
            chunk = max(4, n // int(rng.integers(2, 5)))
            for i in range(0, n - 1, chunk):
                seg = px[i:min(n, i + chunk + 1)]
                th = max(1, int(round(base_th * rng.uniform(0.75, 1.25))))
                cv2.polylines(layer, [np.round(seg).astype(np.int32)], False, 255, th, cv2.LINE_AA)
        dark = np.maximum(dark, layer.astype(np.float32) / 255.0 * level)
    # stray marks
    for _ in range(int(rng.integers(0, 4))):
        p0 = np.array([rng.uniform(40, IMG_W - 40), rng.uniform(40, IMG_H - 40)])
        L = rng.uniform(4, 30)
        a = rng.uniform(0, 2 * math.pi)
        pts = np.stack([p0 + (L * k / 5) * np.array([math.cos(a + 0.2 * k), math.sin(a + 0.2 * k)]) for k in range(6)])
        layer = np.zeros((H, W), np.uint8)
        cv2.polylines(layer, [np.round(pts * SS).astype(np.int32)], False, 255, SS * 2, cv2.LINE_AA)
        dark = np.maximum(dark, layer.astype(np.float32) / 255.0 * rng.uniform(30, 110))
    dark = cv2.resize(dark, (IMG_W, IMG_H), interpolation=cv2.INTER_AREA)
    # graphite texture: ink is slightly speckled
    tex = 1 - 0.10 * np.clip(rng.normal(0, 1, dark.shape), -2, 2).astype(np.float32) * (dark > 0)
    img = _paper(rng, faint) - dark * tex
    img += rng.normal(0, 0.7, img.shape) * (rng.random(img.shape) < 0.04)
    # quantize lightly so PNGs stay small
    img = (np.round(img / 2) * 2).clip(0, 255).astype(np.uint8)
    return img, {"theta_deg": math.degrees(theta), "unit_px": unit}


# ---------------------------------------------------------------- public API
def _pick_state(eid: str, p, rng) -> str:
    score = rng.choice([2, 1, 0.5, 0], p=np.array(p) / sum(p))
    if eid == "E01":  # the frame is always drawn; it can only be distorted
        return "accurate" if score == 2 else "distorted"
    if score == 2:
        return "accurate"
    if score == 1:
        return "distorted" if rng.random() < 0.5 else "misplaced"
    if score == 0.5:
        return "distorted+misplaced"
    return "omitted"


def generate_drawing(seed: int, profile: str = "typical") -> tuple[bytes, dict]:
    """Return (png_bytes, ground_truth) for a deterministic synthetic drawing."""
    if profile not in PROFILES:
        raise ValueError(f"unknown profile {profile!r}; choose from {sorted(PROFILES)}")
    prof = PROFILES[profile]
    rng = np.random.default_rng([seed, sorted(PROFILES).index(profile)])
    per_element, strokes_by_el = [], {}
    for el in ELEMENTS:
        state = _pick_state(el.id, prof["p"], rng)
        detail = {}
        strokes = [s.copy() for s in el.strokes]
        if state != "omitted":
            if "distorted" in state:
                strokes, detail["distortion"] = distort(el, strokes, rng)
            strokes = accurate(el, strokes, rng)
            if "misplaced" in state:
                strokes, v = misplace(el, strokes, rng)
                detail["offset"] = [round(float(v[0]), 3), round(float(v[1]), 3)]
            strokes_by_el[el.id] = strokes
        per_element.append({"element_id": el.id, "score": SCORE_OF_STATE[state], "state": state, **detail})
    img, xform = render(strokes_by_el, rng, prof["faint"])
    buf = io.BytesIO()
    Image.fromarray(img).save(buf, format="PNG", optimize=True)
    gt = {
        "seed": seed,
        "profile": profile,
        "synthetic": True,
        "per_element": per_element,
        "total_score": float(sum(e["score"] for e in per_element)),
        "render": {k: round(v, 2) for k, v in xform.items()},
    }
    return buf.getvalue(), gt


# ---------------------------------------------------------------- recall trials
# Complex-figure tests are usually given three times: copy, immediate recall (a few minutes later)
# and delayed recall (about 20-30 minutes later, without warning). Memory drawings keep the overall
# structure better than the small details; most is lost between copy and immediate recall, and the
# delayed drawing is usually close to the immediate one. These numbers are our
# own illustrative choices for synthetic data, not published norms.
TRIALS = ("copy", "immediate", "delayed")
RECALL_RULES = {
    #             P(forget) frame, detail   P(one step worse)
    "immediate": {"forget": (0.08, 0.32), "worse": 0.30},
    "delayed": {"forget": (0.02, 0.07), "worse": 0.10},   # applied to the immediate drawing: a small further loss
}
WORSE = {"accurate": ("distorted", "misplaced"), "distorted": ("distorted+misplaced",),
         "misplaced": ("distorted+misplaced",), "distorted+misplaced": ("distorted+misplaced",)}


def _recall_state(el, copy_state: str, trial: str, rng) -> str:
    rule = RECALL_RULES[trial]
    if copy_state == "omitted":
        return "omitted"           # what was never copied is not recalled
    p_forget = rule["forget"][0 if el.frame else 1]
    if el.id != "E01" and rng.random() < p_forget:
        return "omitted"
    if rng.random() < rule["worse"]:
        nxt = WORSE[copy_state]
        state = str(nxt[int(rng.integers(len(nxt)))])
        return "distorted" if el.id == "E01" else state  # the frame can only be distorted
    return copy_state


def _render_states(states: dict, seed_key, faint: bool) -> tuple[bytes, list, dict]:
    rng = np.random.default_rng(seed_key)
    per_element, strokes_by_el = [], {}
    for el in ELEMENTS:
        state = states[el.id]
        detail = {}
        strokes = [s.copy() for s in el.strokes]
        if state != "omitted":
            if "distorted" in state:
                strokes, detail["distortion"] = distort(el, strokes, rng)
            strokes = accurate(el, strokes, rng)
            if "misplaced" in state:
                strokes, v = misplace(el, strokes, rng)
                detail["offset"] = [round(float(v[0]), 3), round(float(v[1]), 3)]
            strokes_by_el[el.id] = strokes
        per_element.append({"element_id": el.id, "score": SCORE_OF_STATE[state], "state": state, **detail})
    img, xform = render(strokes_by_el, rng, faint)
    buf = io.BytesIO()
    Image.fromarray(img).save(buf, format="PNG", optimize=True)
    return buf.getvalue(), per_element, xform


def generate_trials(seed: int, profile: str = "typical") -> dict[str, tuple[bytes, dict]]:
    """Copy, immediate-recall and delayed-recall drawings by the same synthetic child.

    The copy is exactly generate_drawing(seed, profile). Each recall drawing starts from the copy's
    element states, forgets some elements (details more often than the frame) and draws others worse.
    """
    copy_png, copy_gt = generate_drawing(seed, profile)
    out = {"copy": (copy_png, {**copy_gt, "trial": "copy"})}
    states = {e["element_id"]: e["state"] for e in copy_gt["per_element"]}
    for k, trial in enumerate(("immediate", "delayed"), 1):
        rng = np.random.default_rng([seed, 900 + k])
        states = {el.id: _recall_state(el, states[el.id], trial, rng) for el in ELEMENTS}
        png, per, xform = _render_states(states, [seed, 950 + k], PROFILES[profile]["faint"])
        out[trial] = (png, {"seed": seed, "profile": profile, "trial": trial, "synthetic": True, "per_element": per,
                            "total_score": float(sum(e["score"] for e in per)),
                            "render": {kk: round(v, 2) for kk, v in xform.items()}})
    return out


# ---------------------------------------------------------------- CLI
EVAL_PLAN = [("complete", 6), ("typical", 8), ("sparse", 5), ("distorted", 6), ("faint", 5)]
SEED_PLAN = ["complete", "typical", "typical", "distorted", "sparse", "faint", "typical", "distorted"]


def write_eval_set(out: Path, seed_base: int = 1000, plan=EVAL_PLAN) -> None:
    out.mkdir(parents=True, exist_ok=True)
    items, k = [], 0
    for profile, n in plan:
        for _ in range(n):
            k += 1
            seed = seed_base + k
            png, gt = generate_drawing(seed, profile)
            fname = f"EVAL-{k:03d}.png"
            (out / fname).write_bytes(png)
            items.append({"id": f"EVAL-{k:03d}", "file": fname, **gt})
    (out / "ground_truth.json").write_text(json.dumps(items, indent=1))
    print(f"wrote {len(items)} drawings to {out}")


def write_seed_set(out: Path, seed_base: int = 5000) -> None:
    out.mkdir(parents=True, exist_ok=True)
    manifest = []
    for i, profile in enumerate(SEED_PLAN, 1):
        png, gt = generate_drawing(seed_base + i, profile)
        sid = f"SYN-{i:04d}"
        (out / f"{sid}.png").write_bytes(png)
        manifest.append({
            "id": sid,
            "file": f"{sid}.png",
            "profile": profile,
            "ground_truth": {
                "per_element": [{"element_id": e["element_id"], "score": e["score"]} for e in gt["per_element"]],
                "total_score": gt["total_score"],
            },
        })
    (out / "manifest.json").write_text(json.dumps(manifest, indent=1))
    print(f"wrote {len(manifest)} seed drawings to {out}")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out", help="write a custom set to this dir instead of eval_set/seed_set")
    ap.add_argument("--n", type=int, default=40)
    ap.add_argument("--seed-base", type=int, default=9000)
    a = ap.parse_args(argv)
    here = Path(__file__).resolve().parent
    if a.out:
        per = max(1, a.n // len(PROFILES))
        write_eval_set(Path(a.out), a.seed_base, [(p, per) for p in PROFILES])
    else:
        write_eval_set(here / "eval_set")
        write_seed_set(here / "seed_set")


if __name__ == "__main__":
    main()
