"""MOCK scorer — for tests and local simulation ONLY (MOCK_SCORER=1).

Produces a /score-shaped response with deterministic, clearly fake values so the
agent pipeline can run without workstream A's CV engine. It never inspects the
drawing; it must not be used to produce real draft scores.
"""
from __future__ import annotations

import base64
import hashlib
import struct
import zlib

ELEMENTS = [
    ("E01", "Base rectangle"), ("E02", "Diagonal cross"), ("E03", "Horizontal midline"),
    ("E04", "Vertical midline"), ("E05", "Roof triangle"), ("E06", "Right pennant"),
    ("E07", "Dotted circle (upper left)"), ("E08", "Small square (lower left)"),
    ("E09", "Parallel ticks (upper right)"), ("E10", "Wave line (lower right)"),
    ("E11", "Star above roof"), ("E12", "Left antenna"), ("E13", "Center diamond"),
    ("E14", "Base stand"), ("E15", "Cross in small square"), ("E16", "Crescent beside roof"),
    ("E17", "Bottom edge ticks"), ("E18", "Corner arrow"),
]
SCORES = (2, 2, 2, 1, 2, 0.5, 2, 1, 0)


def _tiny_png(w: int = 4, h: int = 4) -> bytes:
    raw = b"".join(b"\x00" + b"\xff\xff\xff" * w for _ in range(h))

    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


def score_image(image_bytes: bytes) -> dict:
    if not image_bytes:
        raise ValueError("BAD_IMAGE: empty image")
    seed = hashlib.sha256(image_bytes).digest()
    per = []
    for i, (eid, name) in enumerate(ELEMENTS):
        score = SCORES[seed[i] % len(SCORES)]
        conf = round(0.45 + (seed[i + 1] / 255) * 0.5, 2)
        per.append({
            "element_id": eid, "name": name, "score": score, "max": 2, "confidence": conf,
            "bbox": [10 * i, 10, 40, 40], "note": "MOCK scorer output (test only).",
        })
    low = [p["element_id"] for p in per if p["confidence"] < 0.6]
    flags = []
    if low:
        flags.append({"code": "ELEMENT_LOW_CONFIDENCE", "severity": "info",
                      "message": "Some elements have low confidence.", "element_ids": low})
    return {
        "rubric_version": "ccf-1.0",
        "figure": "MOCK SCORER (test only) — Constellate Complex Figure",
        "per_element": per,
        "total_score": float(sum(p["score"] for p in per)),
        "max_total": 36,
        "overall_confidence": round(sum(p["confidence"] for p in per) / len(per), 2),
        "flags": flags,
        "annotated_image": base64.b64encode(_tiny_png()).decode(),
        "processing_ms": 1,
        "synthetic_notice": "Draft score for clinician review. Not a clinical determination.",
    }
