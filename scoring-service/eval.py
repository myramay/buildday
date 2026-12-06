"""Evaluate the CV scoring engine against synthetic ground truth.

    python eval.py                          # synth/eval_set -> EVAL_RESULTS.md
    python eval.py --set DIR --no-write     # any set written by synth.generate
    python eval.py --set DIR --errors       # also list every disagreement

The engine only ever sees the PNG bytes; ground truth is read here, after
scoring, purely for comparison.
"""
from __future__ import annotations

import argparse
import json
import time
from collections import defaultdict
from pathlib import Path

import numpy as np

from app.scoring.engine import score_image
from app.scoring.learned import default_model
from app.scoring.figure import ELEMENT_IDS, ELEMENT_BY_ID

HERE = Path(__file__).resolve().parent
LEVELS = [0, 0.5, 1, 2]


def run(set_dir: Path, show_errors: bool = False, model="default") -> dict:
    items = json.loads((set_dir / "ground_truth.json").read_text())
    pairs = []          # (element_id, gt, pred, conf, state, item_id)
    totals = []         # (gt_total, pred_total)
    flags_seen = defaultdict(int)
    ms = []
    by_profile = defaultdict(list)
    for it in items:
        t = time.perf_counter()
        res = score_image((set_dir / it["file"]).read_bytes(), model=model)
        ms.append((time.perf_counter() - t) * 1000)
        pred = {p["element_id"]: p for p in res["per_element"]}
        for g in it["per_element"]:
            p = pred[g["element_id"]]
            pairs.append((g["element_id"], g["score"], p["score"], p["confidence"], g.get("state", ""), it["id"]))
        totals.append((it["total_score"], res["total_score"]))
        by_profile[it.get("profile", "?")].append((it["total_score"], res["total_score"]))
        for f in res["flags"]:
            flags_seen[f["code"]] += 1

    gt = np.array([p[1] for p in pairs], float)
    pr = np.array([p[2] for p in pairs], float)
    cf = np.array([p[3] for p in pairs], float)
    exact = gt == pr
    step = np.array([abs(LEVELS.index(a) - LEVELS.index(b)) for a, b in zip(gt, pr)])
    within1 = step <= 1
    T = np.array(totals, float)
    per_el = {}
    for eid in ELEMENT_IDS:
        m = np.array([p[0] == eid for p in pairs])
        per_el[eid] = (float(exact[m].mean()), float(within1[m].mean()))
    confusion = np.zeros((4, 4), int)
    for a, b in zip(gt, pr):
        confusion[LEVELS.index(a), LEVELS.index(b)] += 1
    res = {
        "n_drawings": len(items),
        "n_elements": len(pairs),
        "exact": float(exact.mean()),
        "within_one": float(within1.mean()),
        "total_mae": float(np.abs(T[:, 0] - T[:, 1]).mean()),
        "total_bias": float((T[:, 1] - T[:, 0]).mean()),
        "pearson": float(np.corrcoef(T[:, 0], T[:, 1])[0, 1]),
        "conf_right": float(cf[exact].mean()) if exact.any() else float("nan"),
        "conf_wrong": float(cf[~exact].mean()) if (~exact).any() else float("nan"),
        "per_element": per_el,
        "confusion": confusion.tolist(),
        "by_profile": {k: (len(v), float(np.mean([abs(a - b) for a, b in v]))) for k, v in by_profile.items()},
        "flags": dict(flags_seen),
        "ms_mean": float(np.mean(ms)),
        "totals": totals,
    }
    if show_errors:
        for eid, g, p, c, state, iid in pairs:
            if g != p:
                print(f"  {iid} {eid} gt={g:<3} pred={p:<3} conf={c:.2f} state={state}")
    return res


def report_md(r: dict, set_name: str, rules: dict | None = None, model_meta: dict | None = None) -> str:
    """r = the deployed configuration (rules + learned layer); rules = the rule-based engine alone."""
    L = []
    L.append("# CCF-1 scoring engine: evaluation on synthetic drawings\n")
    if rules is not None:
        tr = (model_meta or {}).get("trained_on", {})
        L.append("## Rules vs learned layer\n")
        L.append("The engine measures each element, then scores it with fixed rules. The **learned layer** "
                 "(`app/scoring/learned.py`) is a small softmax model on those same measurements, pre-trained on "
                 f"{tr.get('synthetic_drawings', '?')} *other* synthetic drawings (seeds 40000+); it never saw "
                 "this set. In Jira it is retrained from clinician reviews (see `docs/learning.md`).\n")
        L.append("| Metric | Rules only | Rules + learned layer |\n|---|---|---|")
        L.append(f"| Per-element exact agreement | {rules['exact']:.1%} | **{r['exact']:.1%}** |")
        L.append(f"| Within one step | {rules['within_one']:.1%} | {r['within_one']:.1%} |")
        L.append(f"| Total score MAE (of 36) | {rules['total_mae']:.2f} | {r['total_mae']:.2f} |")
        L.append(f"| Pearson r, total scores | {rules['pearson']:.3f} | {r['pearson']:.3f} |")
        L.append(f"| Mean confidence when right / wrong | {rules['conf_right']:.2f} / {rules['conf_wrong']:.2f} "
                 f"| {r['conf_right']:.2f} / {r['conf_wrong']:.2f} |\n")
        L.append("| Element | Rules exact | Learned exact |\n|---|---|---|")
        for eid in r["per_element"]:
            L.append(f"| {eid} {ELEMENT_BY_ID[eid].name} | {rules['per_element'][eid][0]:.0%} "
                     f"| {r['per_element'][eid][0]:.0%} |")
        L.append("\nThe sections below describe the deployed configuration (rules + learned layer).\n")
    L.append("> **Synthetic data only.** These numbers compare the CV engine with the labels of *generated* "
             "drawings (`synth/generate.py`), whose distortions were designed by the same team that wrote "
             "the engine. They show the pipeline works end to end and is internally consistent. They are "
             "**not** evidence of agreement with clinicians on real children's drawings, and the engine is "
             "not clinically validated. Every output is a draft score for clinician review.\n")
    L.append(f"Set: `{set_name}`: {r['n_drawings']} drawings, {r['n_elements']} element ratings. "
             "Reproduce with `python eval.py`.\n")
    L.append("Decision thresholds and the confidence reliability table (`RELIABILITY` in "
             "`app/scoring/engine.py`) were tuned on a separate development set (80 drawings, seeds "
             "9000+, not committed), not on this evaluation set.\n")
    L.append("## Headline\n")
    L.append("| Metric | Value |\n|---|---|")
    L.append(f"| Per-element exact agreement | **{r['exact']:.1%}** |")
    L.append(f"| Per-element within one step (0 / 0.5 / 1 / 2) | {r['within_one']:.1%} |")
    L.append(f"| Total score MAE (of 36) | {r['total_mae']:.2f} |")
    L.append(f"| Total score mean bias (engine minus truth) | {r['total_bias']:+.2f} |")
    L.append(f"| Pearson r, total scores | {r['pearson']:.3f} |")
    L.append(f"| Mean confidence when engine agrees | {r['conf_right']:.2f} |")
    L.append(f"| Mean confidence when engine disagrees | {r['conf_wrong']:.2f} |")
    L.append(f"| Mean processing time per drawing | {r['ms_mean']:.0f} ms |\n")
    L.append("## Per element\n")
    L.append("| Element | Name | Exact | Within one step |\n|---|---|---|---|")
    for eid, (ex, w1) in r["per_element"].items():
        L.append(f"| {eid} | {ELEMENT_BY_ID[eid].name} | {ex:.0%} | {w1:.0%} |")
    L.append("\n## Confusion matrix (rows = ground truth, columns = engine)\n")
    L.append("| truth \\ engine | 0 | 0.5 | 1 | 2 |\n|---|---|---|---|---|")
    for lvl, row in zip(LEVELS, r["confusion"]):
        L.append(f"| **{lvl:g}** | " + " | ".join(str(v) for v in row) + " |")
    L.append("\n## By profile (total score MAE)\n")
    L.append("| Profile | Drawings | MAE |\n|---|---|---|")
    for k, (n, mae) in r["by_profile"].items():
        L.append(f"| {k} | {n} | {mae:.2f} |")
    L.append("\n## Flags raised\n")
    L.append(", ".join(f"`{k}` x{v}" for k, v in sorted(r["flags"].items())) or "none")
    L.append("\n## Caveats\n")
    L.append("- The generator and the engine share the canonical CCF-1 geometry, and the generator's "
             "distortion types (bends, missing parts, stretching, rotation, displacement) are ones we chose. "
             "Real drawings show failure modes we have not modelled (perseveration, overdrawing, erasures, "
             "fragmented strokes, paper photographed at an angle).")
    L.append("- The hardest calls are between 1 and 0.5 (distorted *and* misplaced), and small elements "
             "close to other strokes.")
    L.append("- Next step before any clinical use: collect consented, de-identified drawings scored by "
             "two clinicians and measure agreement against them.")
    return "\n".join(L) + "\n"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--set", default=str(HERE / "synth" / "eval_set"))
    ap.add_argument("--no-write", action="store_true")
    ap.add_argument("--errors", action="store_true")
    a = ap.parse_args()
    set_dir = Path(a.set)
    rules = run(set_dir, a.errors, model=None)
    meta = default_model()
    r = run(set_dir, a.errors, model="default") if meta else rules
    print(json.dumps({"rules": {k: v for k, v in rules.items() if k not in ("totals", "per_element", "confusion")},
                      "learned": {k: v for k, v in r.items() if k not in ("totals", "per_element", "confusion")}
                      if meta else None}, indent=1))
    if not a.no_write:
        name = set_dir.relative_to(HERE) if set_dir.is_relative_to(HERE) else set_dir
        (HERE / "EVAL_RESULTS.md").write_text(report_md(r, Path(name).as_posix(), rules if meta else None, meta),
                                             encoding="utf-8")
        print("wrote EVAL_RESULTS.md")


if __name__ == "__main__":
    main()
