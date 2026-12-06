#!/usr/bin/env python3
"""Build forge-app/src/seed/generated/seed-data.js — the synthetic demo data bundle.

Everything this script produces is SYNTHETIC. No real people, no real test materials.

What it does
------------
1. Finds a synthetic drawing set:
     --seed-set DIR (default: scoring-service/synth/seed_set) with manifest.json:
       [{"id": "SYN-0001", "file": "SYN-0001.png", "profile": "...",
         "ground_truth": {"per_element": [{"element_id": "E01", "score": 2}, ...], "total_score": 31.5}}]
   If that set is missing, it generates (once) a small procedural fixture set under
   forge-app/src/seed/fixtures/seed_set/ so the Forge app still has something to seed.
2. Loads the REAL scoring engine (`app.scoring.engine.score_image(png_bytes) -> dict`, the /score
   response of docs/contracts.md §2) from --service DIR (default: scoring-service). If the engine
   cannot be imported it falls back to a clearly-labelled "fixture" engine (ground truth plus small
   deterministic disagreements) and prints a loud warning. `--require-engine` turns that into an error.
3. Precomputes draft scores (source "seed") for the "needs review" and "complete" stages.
4. Writes an ESM module whose default export is consumed by forge-app/src/seed/plan.js.

Usage
-----
    /Users/myraclark/seen_v0/scoring-service/.venv/bin/python scripts/build-seed-data.py
    ... --seed-set scoring-service/synth/seed_set --service scoring-service --require-engine
"""
from __future__ import annotations

import argparse
import base64
import io
import json
import math
import random
import sys
from datetime import datetime, timezone
from pathlib import Path

from PIL import Image, ImageDraw

REPO = Path(__file__).resolve().parents[1]
DEFAULT_SEED_SET = REPO / "scoring-service" / "synth" / "seed_set"
DEFAULT_SERVICE = REPO / "scoring-service"
FIXTURE_DIR = REPO / "forge-app" / "src" / "seed" / "fixtures" / "seed_set"
DEFAULT_OUT = REPO / "forge-app" / "src" / "seed" / "generated" / "seed-data.js"
MAX_BYTES = 1_500_000

RUBRIC_VERSION = "ccf-1.0"
SYNTHETIC_NOTICE = "Draft score for clinician review. Not a clinical determination."

# Our own 18-element rubric names (docs/contracts.md §2). Used if rubric.json is absent.
ELEMENT_NAMES = {
    "E01": "Base rectangle", "E02": "Diagonal cross", "E03": "Horizontal midline",
    "E04": "Vertical midline", "E05": "Roof triangle", "E06": "Right pennant",
    "E07": "Dotted circle (upper left)", "E08": "Small square (lower left)",
    "E09": "Parallel ticks (upper right)", "E10": "Wave line (lower right)",
    "E11": "Star above roof", "E12": "Left antenna", "E13": "Center diamond",
    "E14": "Base stand", "E15": "Cross in small square", "E16": "Crescent beside roof",
    "E17": "Bottom edge ticks", "E18": "Corner arrow",
}
SCORE_VALUES = (0, 0.5, 1, 2)

# ---------------------------------------------------------------------------------------------
# Synthetic case intake data (8 cases, one per demo stage). Pseudonymous refs only.
# Ratings use our own generic 0-3 frequency items (not any published instrument).
# ---------------------------------------------------------------------------------------------
# Ratings use the Constellate Behavior Checklist (demo), scale "cbc-demo-1": our own wording,
# defined in forge-app/src/intake/scales.js (see docs/rating-scales.md). 5 domains x 4 items, 0-3.
RATING_SCALE = {"id": "cbc-demo-1", "name": "Constellate Behavior Checklist (demo)"}
CBC_DOMAINS = [("attention", "A"), ("hyperactivity", "H"), ("mood", "M"), ("social", "S"), ("learning", "L")]
# Item patterns whose mean equals the domain level; variant 1 is a slightly lower teacher/parent echo.
_PATTERNS = {0: [0, 0, 0, 0], 1: [1, 2, 0, 1], 2: [2, 3, 1, 2], 3: [3, 3, 3, 3]}


def _items_for(level, variant):
    vals = list(_PATTERNS[level])
    if variant and max(vals) > 0:
        i = vals.index(max(vals))
        vals[i] -= 1  # domain mean moves by 0.25 only: realistic, below the conflict threshold
    return vals


def ratings(sa, al, fi, pi, er, org, informant="parent", variant=0):
    """Legacy 6-trait arguments mapped onto cbc-demo-1 domains."""
    levels = {"attention": round((sa + fi) / 2), "hyperactivity": al, "mood": er, "social": pi, "learning": org}
    items, domain_scores = [], {}
    for domain, prefix in CBC_DOMAINS:
        vals = _items_for(levels[domain], variant)
        for n, v in enumerate(vals, start=1):
            items.append({"id": f"{prefix}{n}", "domain": domain, "value": v})
        domain_scores[domain] = round(sum(vals) / len(vals), 2)
    return {"scale": RATING_SCALE["id"], "informant": informant, "completedAt": "2026-11-20T15:00:00Z",
            "items": items, "domainScores": domain_scores, "synthetic": True}


def teacher_echo(parent_args):
    """Teacher form that broadly agrees with the parent form (no conflicts)."""
    return ratings(*parent_args, informant="teacher", variant=1)


CASES = [
    dict(childRef="SYN-0001", stage="new_referral", ageYears=7, grade="2",
         referralSource="Synthetic pediatric primary-care referral",
         referralReason="Synthetic referral: family reports difficulty copying shapes and organizing schoolwork.",
         parentFormStatus="missing", teacherFormStatus="missing", parentRatings=None, teacherRatings=None),
    dict(childRef="SYN-0002", stage="missing_teacher_form", ageYears=9, grade="4",
         referralSource="Synthetic school counselor referral",
         referralReason="Synthetic referral: slow, effortful written work; teacher notes trouble with multi-step tasks.",
         parentFormStatus="received", teacherFormStatus="missing",
         parentRatings=ratings(2, 1, 2, 1, 1, 3), teacherRatings=None),
    dict(childRef="SYN-0003", stage="scoring_pending", ageYears=10, grade="5",
         referralSource="Synthetic pediatrician referral",
         referralReason="Synthetic referral: visual-motor concerns raised at annual check-up.",
         parentFormStatus="received", teacherFormStatus="received",
         parentRatings=ratings(2, 3, 2, 1, 2, 2), teacherRatings=ratings(2, 0, 2, 1, 1, 2, informant="teacher")),
    dict(childRef="SYN-0004", stage="scoring_pending", ageYears=8, grade="3",
         referralSource="Synthetic family self-referral",
         referralReason="Synthetic referral: family wants an updated picture of planning and copying skills.",
         parentFormStatus="received", teacherFormStatus="received",
         parentRatings=ratings(1, 1, 2, 0, 1, 2), teacherRatings=teacher_echo((1, 1, 2, 0, 1, 2))),
    dict(childRef="SYN-0005", stage="needs_review", ageYears=11, grade="6",
         referralSource="Synthetic school psychologist referral",
         referralReason="Synthetic referral: organization and planning concerns across settings.",
         parentFormStatus="received", teacherFormStatus="received",
         parentRatings=ratings(2, 1, 2, 1, 3, 3), teacherRatings=ratings(2, 1, 2, 1, 0, 3, informant="teacher")),
    dict(childRef="SYN-0006", stage="needs_review", ageYears=12, grade="7",
         referralSource="Synthetic pediatric neurology referral",
         referralReason="Synthetic referral: follow-up of visual-spatial copying skills.",
         parentFormStatus="received", teacherFormStatus="received",
         parentRatings=ratings(1, 0, 1, 1, 1, 1), teacherRatings=teacher_echo((1, 0, 1, 1, 1, 1))),
    dict(childRef="SYN-0007", stage="complete", ageYears=9, grade="4",
         referralSource="Synthetic pediatrician referral",
         referralReason="Synthetic referral: handwriting and copying concerns.",
         parentFormStatus="received", teacherFormStatus="received",
         parentRatings=ratings(2, 2, 2, 1, 1, 2), teacherRatings=teacher_echo((2, 2, 2, 1, 1, 2))),
    dict(childRef="SYN-0008", stage="complete", ageYears=13, grade="8",
         referralSource="Synthetic school counselor referral",
         referralReason="Synthetic referral: re-check of planning skills before a school transition.",
         parentFormStatus="received", teacherFormStatus="received",
         parentRatings=ratings(1, 1, 1, 2, 2, 1), teacherRatings=teacher_echo((1, 1, 1, 2, 2, 1))),
]
DRAWING_STAGES = {"scoring_pending", "needs_review", "complete"}
DRAFT_STAGES = {"needs_review", "complete"}

# ---------------------------------------------------------------------------------------------
# Procedural fixture drawings (used only when the real synthetic seed set is absent).
# Geometry of OUR OWN complex figure on a 600x450 canvas. bbox = [x, y, w, h].
# ---------------------------------------------------------------------------------------------
W, H = 600, 450
BBOX = {
    "E01": [150, 150, 300, 200], "E02": [150, 150, 300, 200], "E03": [150, 245, 300, 10],
    "E04": [295, 150, 10, 200], "E05": [150, 70, 300, 80], "E06": [450, 200, 70, 100],
    "E07": [175, 165, 60, 60], "E08": [175, 280, 50, 50], "E09": [360, 165, 60, 50],
    "E10": [330, 290, 100, 40], "E11": [285, 25, 30, 30], "E12": [100, 85, 50, 65],
    "E13": [270, 220, 60, 60], "E14": [260, 350, 80, 40], "E15": [175, 280, 50, 50],
    "E16": [390, 80, 30, 40], "E17": [160, 340, 280, 20], "E18": [440, 340, 60, 60],
}
PROFILES = [
    ("accurate", {}),
    ("typical", {"E16": 1, "E09": 1, "E17": 0.5}),
    ("omissions", {"E11": 0, "E16": 0, "E18": 0, "E09": 1}),
    ("distorted", {"E02": 1, "E05": 1, "E06": 0.5, "E10": 1, "E13": 1}),
    ("planning-difficulty", {"E03": 1, "E04": 1, "E07": 0.5, "E15": 0, "E17": 0, "E12": 1}),
    ("sparse", {"E06": 0, "E07": 0, "E10": 0, "E11": 0, "E12": 0, "E15": 0, "E18": 0, "E13": 1}),
]


def _wobble(rng, pts, amp):
    return [(x + rng.uniform(-amp, amp), y + rng.uniform(-amp, amp)) for x, y in pts]


def _line(d, rng, a, b, amp, shift=(0, 0), width=3, segments=8):
    (x0, y0), (x1, y1) = a, b
    pts = [(x0 + (x1 - x0) * t / segments + shift[0], y0 + (y1 - y0) * t / segments + shift[1])
           for t in range(segments + 1)]
    pts = _wobble(rng, pts, amp)
    d.line(pts, fill=0, width=width, joint="curve")


def draw_fixture(profile_scores: dict, seed: int) -> Image.Image:
    """Draw our own complex figure, hand-drawn style. Score 1 = distorted, 0.5 = distorted and
    misplaced, 0 = omitted."""
    rng = random.Random(seed)
    img = Image.new("L", (W, H), 255)
    d = ImageDraw.Draw(img)

    def params(eid):
        s = profile_scores.get(eid, 2)
        amp = 1.5 if s == 2 else 6
        shift = (rng.uniform(15, 25), rng.uniform(10, 20)) if s == 0.5 else (0, 0)
        return s, amp, shift

    def L(eid, a, b, **kw):
        s, amp, shift = params(eid)
        if s == 0:
            return
        _line(d, rng, a, b, amp, shift, **kw)

    def poly(eid, pts):
        for a, b in zip(pts, pts[1:]):
            L(eid, a, b)

    poly("E01", [(150, 150), (450, 150), (450, 350), (150, 350), (150, 150)])
    L("E02", (150, 150), (450, 350)); L("E02", (450, 150), (150, 350))
    L("E03", (150, 250), (450, 250))
    L("E04", (300, 150), (300, 350))
    poly("E05", [(150, 150), (300, 70), (450, 150)])
    poly("E06", [(450, 200), (520, 250), (450, 300)])
    s, amp, shift = params("E07")
    if s:
        cx, cy, r = 205 + shift[0], 195 + shift[1], 28
        pts = [(cx + r * math.cos(t / 20 * 2 * math.pi), cy + r * math.sin(t / 20 * 2 * math.pi)) for t in range(21)]
        d.line(_wobble(rng, pts, amp / 2), fill=0, width=3)
        for dx, dy in ((-8, -6), (8, -6), (0, 8)):
            d.ellipse([cx + dx - 3, cy + dy - 3, cx + dx + 3, cy + dy + 3], fill=0)
    poly("E08", [(175, 280), (225, 280), (225, 330), (175, 330), (175, 280)])
    for i in range(3):
        L("E09", (365 + i * 18, 210), (380 + i * 18, 170))
    s, amp, shift = params("E10")
    if s:
        pts = [(330 + t * 5 + shift[0], 310 + 15 * math.sin(t / 3) + shift[1]) for t in range(21)]
        d.line(_wobble(rng, pts, amp / 2), fill=0, width=3)
    s, amp, shift = params("E11")
    if s:
        cx, cy = 300 + shift[0], 40 + shift[1]
        pts = []
        for k in range(11):
            r = 15 if k % 2 == 0 else 6
            t = -math.pi / 2 + k * math.pi / 5
            pts.append((cx + r * math.cos(t), cy + r * math.sin(t)))
        d.line(_wobble(rng, pts, amp / 3), fill=0, width=2)
    L("E12", (150, 150), (110, 95))
    if params("E12")[0]:
        d.ellipse([102, 87, 116, 101], outline=0, width=3)
    poly("E13", [(300, 222), (328, 250), (300, 278), (272, 250), (300, 222)])
    poly("E14", [(270, 350), (260, 388), (340, 388), (330, 350)])
    L("E15", (178, 283), (222, 327)); L("E15", (222, 283), (178, 327))
    s, amp, shift = params("E16")
    if s:
        d.arc([392 + shift[0], 82 + shift[1], 420 + shift[0], 118 + shift[1]], 270, 90, fill=0, width=3)
    for i in range(6):
        L("E17", (175 + i * 50, 340), (175 + i * 50, 360), segments=2)
    L("E18", (450, 350), (495, 395)); L("E18", (495, 395), (478, 393)); L("E18", (495, 395), (493, 378))
    return img


def ensure_fixture_seed_set() -> Path:
    """Create forge-app/src/seed/fixtures/seed_set (6 procedural drawings + manifest) if absent."""
    manifest = FIXTURE_DIR / "manifest.json"
    if manifest.exists():
        return FIXTURE_DIR
    FIXTURE_DIR.mkdir(parents=True, exist_ok=True)
    entries = []
    for i, (profile, deviations) in enumerate(PROFILES):
        did = f"FIX-{i + 1:04d}"
        img = draw_fixture(deviations, seed=1000 + i)
        fname = f"{did}.png"
        img.save(FIXTURE_DIR / fname, optimize=True)
        per = [{"element_id": e, "score": deviations.get(e, 2)} for e in ELEMENT_NAMES]
        entries.append({"id": did, "file": fname, "profile": profile,
                        "ground_truth": {"per_element": per, "total_score": sum(p["score"] for p in per)}})
    manifest.write_text(json.dumps(entries, indent=2) + "\n")
    print(f"[seed] wrote procedural fixture seed set to {FIXTURE_DIR}")
    return FIXTURE_DIR


# ---------------------------------------------------------------------------------------------
# Engines
# ---------------------------------------------------------------------------------------------
def load_real_engine(service_dir: Path):
    sys.path.insert(0, str(service_dir))
    try:
        from app.scoring.engine import score_image  # type: ignore
        return score_image
    except Exception as exc:  # noqa: BLE001 - report any import problem
        print(f"[seed] real engine unavailable ({type(exc).__name__}: {exc})")
        return None
    finally:
        sys.path.pop(0)


def fixture_engine(png: bytes, ground_truth: dict, seed: int) -> dict:
    """Stand-in for the real engine. Clearly labelled; used only when the engine is missing.
    Draft = ground truth with 2-3 deterministic one-step disagreements."""
    rng = random.Random(seed)
    gt = {p["element_id"]: p["score"] for p in ground_truth["per_element"]}
    flip = set(rng.sample(sorted(gt), 3 if seed % 2 else 2))
    per = []
    for eid, name in ELEMENT_NAMES.items():
        g = gt.get(eid, 0)
        if eid in flip:
            idx = SCORE_VALUES.index(g)
            score = SCORE_VALUES[idx + 1] if idx + 1 < len(SCORE_VALUES) else SCORE_VALUES[idx - 1]
            conf = round(rng.uniform(0.48, 0.66), 2)
        else:
            score, conf = g, round(rng.uniform(0.78, 0.97), 2)
        note = {2: "Present, accurate and correctly placed.", 1: "Present but distorted or misplaced.",
                0.5: "Present, distorted and misplaced; still recognisable.", 0: "Not found in the drawing."}[score]
        per.append({"element_id": eid, "name": name, "score": score, "max": 2, "confidence": conf,
                    "bbox": BBOX[eid], "note": note})
    low = [p["element_id"] for p in per if p["confidence"] < 0.6]
    flags = [{"code": "ELEMENT_LOW_CONFIDENCE", "severity": "info",
              "message": "Some elements have low confidence; please check them.", "element_ids": low}] if low else []
    img = Image.open(io.BytesIO(png)).convert("RGB")
    d = ImageDraw.Draw(img)
    colors = {2: (22, 163, 74), 1: (217, 119, 6), 0.5: (217, 119, 6), 0: (220, 38, 38)}
    for p in per:
        x, y, w, h = p["bbox"]
        d.rectangle([x, y, x + w, y + h], outline=colors[p["score"]], width=2)
        d.text((x + 2, y + 1), p["element_id"], fill=colors[p["score"]])
    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=True)
    total = sum(p["score"] for p in per)
    return {
        "rubric_version": RUBRIC_VERSION,
        "figure": "Constellate Complex Figure (Rey-Osterrieth-style, original design)",
        "per_element": per, "total_score": total, "max_total": 36,
        "overall_confidence": round(sum(p["confidence"] for p in per) / len(per), 2),
        "flags": flags, "annotated_image": base64.b64encode(buf.getvalue()).decode(),
        "processing_ms": 0, "synthetic_notice": SYNTHETIC_NOTICE,
    }


# ---------------------------------------------------------------------------------------------
def shrink_png(raw: bytes, max_dim: int) -> bytes:
    """Downscale (keeping aspect) and re-encode compactly. Done BEFORE scoring so bboxes match."""
    img = Image.open(io.BytesIO(raw))
    resized = max(img.size) > max_dim
    if img.mode not in ("L", "RGB"):
        img = img.convert("RGB")
    if resized:
        scale = max_dim / max(img.size)
        img = img.resize((round(img.width * scale), round(img.height * scale)), Image.LANCZOS)
    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=True)
    out = buf.getvalue()
    return out if resized or len(out) < len(raw) else raw


def recompress_annotated(b64: str, max_dim: int) -> str:
    raw = base64.b64decode(b64)
    img = Image.open(io.BytesIO(raw)).convert("RGB")
    if max(img.size) > max_dim:
        scale = max_dim / max(img.size)
        img = img.resize((round(img.width * scale), round(img.height * scale)), Image.LANCZOS)
    img = img.quantize(colors=32)
    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=True)
    out = buf.getvalue()
    return base64.b64encode(out if len(out) < len(raw) else raw).decode()


def pick_drawings(entries: list, n: int) -> list:
    """Prefer a spread of profiles; cycle if the set is small."""
    by_profile, picked = {}, []
    for e in entries:
        by_profile.setdefault(e.get("profile", "unknown"), []).append(e)
    queues = list(by_profile.values())
    while len(picked) < n and any(queues):
        for q in queues:
            if q and len(picked) < n:
                picked.append(q.pop(0))
    i = 0
    while len(picked) < n:
        picked.append(entries[i % len(entries)]); i += 1
    return picked


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--seed-set", type=Path, default=DEFAULT_SEED_SET)
    ap.add_argument("--service", type=Path, default=DEFAULT_SERVICE)
    ap.add_argument("--out", type=Path, default=DEFAULT_OUT)
    ap.add_argument("--max-dim", type=int, default=900)
    ap.add_argument("--require-engine", action="store_true")
    args = ap.parse_args()

    seed_dir = args.seed_set
    source = "seed_set"
    if not (seed_dir / "manifest.json").exists():
        print(f"[seed] WARNING: {seed_dir}/manifest.json not found; using procedural fixture drawings")
        seed_dir, source = ensure_fixture_seed_set(), "fixture"
    entries = json.loads((seed_dir / "manifest.json").read_text())

    score_image = load_real_engine(args.service)
    if score_image is None:
        if args.require_engine:
            print("[seed] ERROR: --require-engine set but app.scoring.engine.score_image is unavailable")
            return 2
        print("[seed] WARNING: using the FIXTURE engine. Re-run once scoring-service has app/scoring/engine.py.")
    engine_mode = "engine" if score_image else "fixture"

    need = [c for c in CASES if c["stage"] in DRAWING_STAGES]
    drawings = pick_drawings(entries, len(need))
    out_cases = []
    di = 0
    for ci, case in enumerate(CASES):
        c = dict(case)
        c["drawing"], c["draft"] = None, None
        if case["stage"] in DRAWING_STAGES:
            e = drawings[di]; di += 1
            png = shrink_png((seed_dir / e["file"]).read_bytes(), args.max_dim)
            c["drawing"] = {
                "sampleId": e["id"], "profile": e.get("profile", "unknown"),
                "filename": f"synthetic-complex-figure-{case['childRef']}.png",
                "pngBase64": base64.b64encode(png).decode(),
                "groundTruth": {"per_element": e["ground_truth"]["per_element"],
                                "total_score": e["ground_truth"]["total_score"]},
            }
            if case["stage"] in DRAFT_STAGES:
                if score_image:
                    resp = score_image(png)
                else:
                    resp = fixture_engine(png, e["ground_truth"], seed=ci + 7)
                resp = dict(resp)
                annotated = resp.pop("annotated_image", None)
                c["draft"] = {
                    "runId": f"run_seed_{case['childRef'].lower().replace('-', '')}",
                    "engine": engine_mode,
                    "score": resp,
                    "annotatedPngBase64": recompress_annotated(annotated, args.max_dim) if annotated else None,
                }
        out_cases.append(c)

    bundle = {
        "schema": 1,
        "generatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "engine": engine_mode,
        "drawingSource": source,
        "rubricVersion": RUBRIC_VERSION,
        "syntheticNotice": "Synthetic demo data. Pseudonymous SYN- references only; no real people.",
        "ratingScale": RATING_SCALE,
        "cases": out_cases,
    }
    body = json.dumps(bundle, separators=(",", ":"))
    js = ("// GENERATED by scripts/build-seed-data.py — do not edit by hand.\n"
          "// Synthetic demo data only. Pseudonymous SYN- references; no real people.\n"
          f"const seedData = {body};\nexport default seedData;\n")
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(js)
    size = len(js.encode())
    print(f"[seed] wrote {args.out} ({size / 1024:.0f} KB, engine={engine_mode}, drawings={source})")
    if size > MAX_BYTES:
        print(f"[seed] ERROR: output exceeds {MAX_BYTES} bytes; lower --max-dim")
        return 3
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
