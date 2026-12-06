"""Canonical geometry of the Constellate Complex Figure (CCF-1).

CCF-1 is an original Rey-Osterrieth-*style* complex figure designed for
Constellate. It is NOT the Rey figure. This module is the single source of
truth for its geometry; the synthetic generator and the scoring engine both
import it.

Coordinate system ("figure units"): x grows right, y grows down. The base
rectangle spans x in [0, 1] and y in [0, 0.6]. Everything else is placed
relative to it. Each element is a list of strokes; each stroke is an (N, 2)
float array of points (a polyline).
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field

import numpy as np

RECT_W = 1.0
RECT_H = 0.6

# Overall extent of the figure (with a little margin) in figure units.
FIG_XMIN, FIG_XMAX = -0.25, 1.30
FIG_YMIN, FIG_YMAX = -0.52, 0.80


def _line(p, q) -> np.ndarray:
    return np.array([p, q], dtype=float)


def _poly(pts, closed=False) -> np.ndarray:
    arr = np.array(pts, dtype=float)
    if closed:
        arr = np.vstack([arr, arr[:1]])
    return arr


def _arc(cx, cy, r, a0_deg, a1_deg, n=40) -> np.ndarray:
    a = np.radians(np.linspace(a0_deg, a1_deg, n))
    return np.stack([cx + r * np.cos(a), cy + r * np.sin(a)], axis=1)


def _circle(cx, cy, r, n=48) -> np.ndarray:
    return _arc(cx, cy, r, 0, 360, n)


def _star(cx, cy, r_out, r_in, n_points=5) -> np.ndarray:
    pts = []
    for i in range(2 * n_points):
        r = r_out if i % 2 == 0 else r_in
        a = -math.pi / 2 + i * math.pi / n_points
        pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return _poly(pts, closed=True)


def _crescent(cx, cy, r) -> list[np.ndarray]:
    # Outer arc: the left part of a circle between the two tips at +/-45 deg.
    outer = _arc(cx, cy, r, 45, 315, 40)
    # Inner arc: a circle centred 0.4r to the right through the same tips.
    d = 0.4 * r
    tip = np.array([r * math.cos(math.radians(45)), r * math.sin(math.radians(45))])
    r2 = math.hypot(tip[0] - d, tip[1])
    a_tip = math.degrees(math.atan2(tip[1], tip[0] - d))
    inner = _arc(cx + d, cy, r2, a_tip, 360 - a_tip, 32)
    return [outer, inner]


def _wave(x0, x1, y, amp, periods, n=60) -> np.ndarray:
    x = np.linspace(x0, x1, n)
    yy = y + amp * np.sin(2 * math.pi * periods * (x - x0) / (x1 - x0))
    return np.stack([x, yy], axis=1)


def _arrow(p, tip, head_len, head_deg) -> list[np.ndarray]:
    p, tip = np.array(p, float), np.array(tip, float)
    back = (p - tip) / np.linalg.norm(p - tip)
    heads = []
    for sgn in (-1, 1):
        a = math.radians(sgn * head_deg)
        rot = np.array([[math.cos(a), -math.sin(a)], [math.sin(a), math.cos(a)]])
        heads.append(tip + head_len * (rot @ back))
    return [_line(p, tip), np.array([heads[0], tip, heads[1]])]


@dataclass
class Element:
    id: str
    name: str
    strokes: list[np.ndarray]
    # "line" elements are long single strokes spanning the frame; "shape"
    # elements are small compact drawings. Used by the generator to pick
    # realistic distortions and by the engine for search ranges.
    kind: str = "shape"
    # Elements that form the structural frame are weighted in registration.
    frame: bool = False
    meta: dict = field(default_factory=dict)

    @property
    def points(self) -> np.ndarray:
        return np.vstack(self.strokes)

    @property
    def center(self) -> np.ndarray:
        p = self.points
        return (p.min(0) + p.max(0)) / 2

    @property
    def bbox(self) -> tuple[float, float, float, float]:
        p = self.points
        x0, y0 = p.min(0)
        x1, y1 = p.max(0)
        return float(x0), float(y0), float(x1), float(y1)


def build_elements() -> list[Element]:
    W, H = RECT_W, RECT_H
    els = [
        Element("E01", "Base rectangle",
                [_poly([(0, 0), (W, 0), (W, H), (0, H)], closed=True)], "line", True),
        Element("E02", "Diagonal cross",
                [_line((0, 0), (W, H)), _line((W, 0), (0, H))], "line", True),
        Element("E03", "Horizontal midline", [_line((0, H / 2), (W, H / 2))], "line", True),
        Element("E04", "Vertical midline", [_line((W / 2, 0), (W / 2, H))], "line", True),
        Element("E05", "Roof triangle",
                [_poly([(0, 0), (W / 2, -0.30), (W, 0)])], "line"),
        Element("E06", "Right pennant",
                [_poly([(W, 0.06), (W + 0.22, 0.15), (W, 0.24)])]),
        Element("E07", "Dotted circle (upper left)",
                [_circle(0.15, 0.20, 0.065)]
                + [_circle(x, y, 0.008, 10) for x, y in ((0.135, 0.19), (0.165, 0.19), (0.15, 0.215))]),
        Element("E08", "Small square (lower left)",
                [_poly([(0.05, 0.34), (0.18, 0.34), (0.18, 0.47), (0.05, 0.47)], closed=True)]),
        Element("E09", "Parallel ticks (upper right)",
                [_line((0.75 + i * 0.07, 0.16), (0.79 + i * 0.07, 0.27)) for i in range(3)]),
        Element("E10", "Wave line (lower right)", [_wave(0.60, 0.94, 0.51, 0.04, 2)]),
        Element("E11", "Star above roof", [_star(W / 2, -0.42, 0.065, 0.027)]),
        Element("E12", "Left antenna",
                [_line((0.12, -0.072), (0.12, -0.28)), _line((0.07, -0.28), (0.17, -0.28))]),
        Element("E13", "Center diamond",
                [_poly([(0.5, 0.20), (0.60, 0.30), (0.5, 0.40), (0.40, 0.30)], closed=True)]),
        Element("E14", "Base stand",
                [_line((0.40, H), (0.34, H + 0.12)), _line((0.60, H), (0.66, H + 0.12)),
                 _line((0.30, H + 0.12), (0.70, H + 0.12))]),
        Element("E15", "Cross in small square",
                [_line((0.115, 0.36), (0.115, 0.45)), _line((0.07, 0.405), (0.16, 0.405))]),
        Element("E16", "Crescent beside roof", _crescent(0.86, -0.24, 0.06)),
        Element("E17", "Bottom edge ticks",
                [_line((0.76 + i * 0.08, H), (0.76 + i * 0.08, H + 0.07)) for i in range(3)]),
        Element("E18", "Corner arrow", _arrow((0, H), (-0.16, H + 0.14), 0.055, 28)),
    ]
    return els


ELEMENTS: list[Element] = build_elements()
ELEMENT_BY_ID = {e.id: e for e in ELEMENTS}
ELEMENT_IDS = [e.id for e in ELEMENTS]


def densify(stroke: np.ndarray, step: float) -> np.ndarray:
    """Resample a polyline so consecutive points are at most `step` apart."""
    out = [stroke[0]]
    for a, b in zip(stroke[:-1], stroke[1:]):
        n = max(1, int(math.ceil(np.linalg.norm(b - a) / step)))
        t = np.linspace(0, 1, n + 1)[1:, None]
        out.extend(a + (b - a) * t)
    return np.array(out)


def element_points(el: Element, step: float = 0.005) -> np.ndarray:
    return np.vstack([densify(s, step) for s in el.strokes])
