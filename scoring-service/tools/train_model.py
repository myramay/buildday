"""Pre-train the learned scoring layer on synthetic drawings -> app/scoring/model_default.json.

    python tools/train_model.py                  # 600 training + 100 validation drawings
    python tools/train_model.py --n-train 200    # quicker

Training drawings use seeds 40000+ and validation 30000+, so neither overlaps synth/eval_set,
synth/seed_set or the development set used to tune the rule thresholds (9000+).
The model never sees synth/eval_set; eval.py reports on it.
"""
from __future__ import annotations

import argparse
import json
import sys
import tempfile
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HERE))

from app.scoring import learned  # noqa: E402
from synth.generate import PROFILES, write_eval_set  # noqa: E402


def _score_rules(path: str) -> list[dict]:
    from app.scoring.engine import score_image
    out = score_image(Path(path).read_bytes(), model=None)
    return [{"element_id": p["element_id"], "rule_score": p["rule_score"], "measurements": p["measurements"]}
            for p in out["per_element"]]


def collect(set_dir: Path, workers: int) -> list[dict]:
    gt = json.loads((set_dir / "ground_truth.json").read_text())
    paths = [str(set_dir / d["file"]) for d in gt]
    with ProcessPoolExecutor(max_workers=workers) as ex:
        scored = list(ex.map(_score_rules, paths))
    rows = []
    for d, per in zip(gt, scored):
        truth = {e["element_id"]: e["score"] for e in d["per_element"]}
        for p in per:
            rows.append({**p, "final_score": truth[p["element_id"]], "group": d["id"]})
    return rows


def xy(rows):
    X = np.array([learned.feature_vector(r["element_id"], r["measurements"], r["rule_score"]) for r in rows])
    y = np.array([learned.class_index(r["final_score"]) for r in rows])
    rule = np.array([learned.class_index(r["rule_score"]) for r in rows])
    return X, y, rule


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--n-train", type=int, default=600)
    ap.add_argument("--n-val", type=int, default=100)
    ap.add_argument("--workers", type=int, default=6)
    ap.add_argument("--l2", type=float, default=1e-3)
    ap.add_argument("--out", default=str(learned.DEFAULT_PATH))
    a = ap.parse_args()

    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        per_train = max(1, a.n_train // len(PROFILES))
        per_val = max(1, a.n_val // len(PROFILES))
        write_eval_set(tmp / "train", 40000, [(p, per_train) for p in PROFILES])
        write_eval_set(tmp / "val", 30000, [(p, per_val) for p in PROFILES])
        train = collect(tmp / "train", a.workers)
        val = collect(tmp / "val", a.workers)

    Xt, yt, _ = xy(train)
    Xv, yv, rv = xy(val)
    params = learned.fit(Xt, yt, l2=a.l2)
    probe = {**params}
    pv = learned.predict_proba(probe, Xv)
    pred = pv.argmax(1)
    conf = pv.max(1)
    acc_rules, acc_model = float(np.mean(rv == yv)), float(np.mean(pred == yv))
    # confidence calibration on validation: agreement within confidence bands
    bands = []
    for lo, hi in ((0, .6), (.6, .8), (.8, .9), (.9, 1.01)):
        s = (conf >= lo) & (conf < hi)
        if s.any():
            bands.append({"band": f"{lo:.1f}-{min(hi, 1):.1f}", "n": int(s.sum()),
                          "agreement": round(float(np.mean(pred[s] == yv[s])), 3)})
    metrics = {"validation_agreement": {"rules": round(acc_rules, 4), "learned": round(acc_model, 4)},
               "validation_drawings": len(set(r["group"] for r in val)), "confidence_bands": bands}
    model = learned.make_model(params, model_id="pretrained-synthetic-v1", source="pretrained-synthetic",
                               trained_on={"synthetic_drawings": len(set(r["group"] for r in train)),
                                           "elements": len(train), "seed_base": 40000},
                               metrics=metrics)
    Path(a.out).write_text(json.dumps(model, separators=(",", ":")))
    print(json.dumps(metrics, indent=1))
    print(f"wrote {a.out}")


if __name__ == "__main__":
    main()
