"""Learned scoring layer: a small softmax model on top of the engine's own measurements.

The rule-based engine (engine.py) measures each element (coverage, shape fidelity, displacement...)
and applies fixed thresholds. This layer learns how those same measurements map to the score a
clinician gives, so it can correct systematic rule errors and adapt to a clinic's conventions.

- Pre-trained on synthetic drawings (tools/train_model.py) -> model_default.json.
- Retrained from clinician reviews (learn()): the fit starts at the pre-trained weights and is
  pulled back towards them (an L2 prior), so a handful of reviews moves it only a little.
- A retrained model is only switched on when it beats both the rules and the current model on
  reviews it was not trained on (grouped cross-validation by work item).

numpy only. Every number here comes from synthetic drawings or clinician-reviewed drafts.
"""
from __future__ import annotations

import json
import math
from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path

import numpy as np

CLASSES = (0, 0.5, 1, 2)
ELEMENT_IDS = tuple(f"E{i:02d}" for i in range(1, 19))
MEASUREMENTS = ("recall", "tight", "min_part", "precision", "ink_prec", "disp", "log_scale",
                "scale_gain", "r0", "anchored", "not_found", "rescued")
DEFAULT_PATH = Path(__file__).with_name("model_default.json")
SCHEMA = 1


# ------------------------------------------------------------------ features
def measurements_from(r: dict) -> dict:
    """The engine's per-element analysis dict -> the stored measurement record (rounded, JSON-safe)."""
    return {
        "recall": round(float(r["recall"]), 4),
        "tight": round(float(r["tight"]), 4),
        "min_part": round(float(r["min_part"]), 4),
        "precision": round(float(r["precision"]), 4),
        "ink_prec": round(float(r["ink_prec"]), 4),
        "disp": round(float(r["disp"]), 4),
        "log_scale": round(abs(math.log(float(r["scale"]))), 4),
        "scale_gain": round(float(r.get("scale_gain", 0.0)), 4),
        "r0": round(float(r.get("r0", 0.0)), 4),
        "anchored": 1.0 if r.get("anchored") else 0.0,
        "not_found": 1.0 if r.get("present_override") is False else 0.0,
        "rescued": 1.0 if r.get("rescued") else 0.0,
    }


def feature_vector(element_id: str, measurements: dict, rule_score: float) -> np.ndarray:
    m = [float(measurements.get(k, 0.0)) for k in MEASUREMENTS]
    el = [1.0 if element_id == e else 0.0 for e in ELEMENT_IDS]
    rs = [1.0 if rule_score == c else 0.0 for c in CLASSES]
    return np.array(m + el + rs, dtype=np.float64)


N_FEATURES = len(MEASUREMENTS) + len(ELEMENT_IDS) + len(CLASSES)


def class_index(score) -> int:
    return CLASSES.index(float(score))  # 2.0 == 2, so ints and floats both match


# ------------------------------------------------------------------ model
def _softmax(z: np.ndarray) -> np.ndarray:
    z = z - z.max(axis=1, keepdims=True)
    e = np.exp(z)
    return e / e.sum(axis=1, keepdims=True)


def _standardize(model: dict, X: np.ndarray) -> np.ndarray:
    return (X - np.asarray(model["mean"])) / np.asarray(model["std"])


def predict_proba(model: dict, X: np.ndarray) -> np.ndarray:
    X = np.atleast_2d(X)
    W, b = np.asarray(model["W"]), np.asarray(model["b"])
    return _softmax(_standardize(model, X) @ W + b)


def predict(model: dict, element_id: str, measurements: dict, rule_score: float) -> tuple[float, float]:
    """Learned score and its probability for one element."""
    p = predict_proba(model, feature_vector(element_id, measurements, rule_score))[0]
    i = int(np.argmax(p))
    return CLASSES[i], float(p[i])


def fit(X: np.ndarray, y: np.ndarray, *, mean=None, std=None, prior: dict | None = None,
        l2: float = 1e-3, prior_strength: float = 0.0, weights: np.ndarray | None = None,
        iters: int = 1500, lr: float = 0.5) -> dict:
    """Softmax regression by full-batch gradient descent (Nesterov momentum).

    With `prior`, the penalty is prior_strength * ||W - W_prior||^2 (fine-tuning that stays close to
    the pre-trained model); otherwise plain L2 towards zero.
    """
    n, d = X.shape
    k = len(CLASSES)
    mean = np.asarray(mean if mean is not None else X.mean(0))
    std = np.asarray(std if std is not None else X.std(0))
    std = np.where(std < 1e-6, 1.0, std)
    Z = (X - mean) / std
    Y = np.zeros((n, k))
    Y[np.arange(n), y] = 1.0
    w = np.ones(n) if weights is None else np.asarray(weights, float)
    w = w / w.sum()
    if prior is not None:
        W0, b0 = np.asarray(prior["W"], float), np.asarray(prior["b"], float)
        lam = prior_strength
    else:
        W0, b0 = np.zeros((d, k)), np.zeros(k)
        lam = l2
    W, b = W0.copy(), b0.copy()
    vW, vb = np.zeros_like(W), np.zeros_like(b)
    mu = 0.9
    for _ in range(iters):
        Wl, bl = W + mu * vW, b + mu * vb
        P = _softmax(Z @ Wl + bl)
        G = (P - Y) * w[:, None]
        gW = Z.T @ G + 2 * lam * (Wl - W0)
        gb = G.sum(0)
        vW = mu * vW - lr * gW
        vb = mu * vb - lr * gb
        W, b = W + vW, b + vb
    return {"W": W.round(6).tolist(), "b": b.round(6).tolist(),
            "mean": mean.round(6).tolist(), "std": std.round(6).tolist()}


def make_model(params: dict, *, model_id: str, source: str, trained_on: dict, metrics: dict | None = None) -> dict:
    return {
        "schema": SCHEMA,
        "kind": "softmax",
        "id": model_id,
        "source": source,                 # "pretrained-synthetic" | "clinician-reviews"
        "classes": list(CLASSES),
        "features": list(MEASUREMENTS) + [f"element:{e}" for e in ELEMENT_IDS] + [f"rule:{c:g}" for c in CLASSES],
        "trained_on": trained_on,
        "metrics": metrics or {},
        "created_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        **params,
    }


def valid_model(model) -> bool:
    try:
        if not isinstance(model, dict) or model.get("schema") != SCHEMA or model.get("kind") != "softmax":
            return False
        W = np.asarray(model["W"], float)
        return (W.shape == (N_FEATURES, len(CLASSES)) and len(model["b"]) == len(CLASSES)
                and len(model["mean"]) == N_FEATURES and len(model["std"]) == N_FEATURES
                and np.isfinite(W).all())
    except (KeyError, TypeError, ValueError):
        return False


@lru_cache(maxsize=1)
def default_model() -> dict | None:
    try:
        model = json.loads(DEFAULT_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return model if valid_model(model) else None


# ------------------------------------------------------------------ learning from reviews
# Pull towards the pre-trained weights. The loss is the MEAN cross-entropy, so dividing by the number
# of examples makes this behave like a fixed prior: strong with a few reviews, fading as reviews add up.
PRIOR_STRENGTH = 30.0
MIN_REVIEWS_TO_SWITCH = 5  # never switch models on fewer reviewed drawings than this
FOLDS = 5


def _examples_to_xy(examples: list[dict]):
    X, y, rule, groups, eids = [], [], [], [], []
    for ex in examples:
        try:
            eid = str(ex["element_id"])
            m = ex["measurements"]
            rs = ex["rule_score"]
            fs = ex["final_score"]
            if eid not in ELEMENT_IDS or not isinstance(m, dict):
                continue
            X.append(feature_vector(eid, m, float(rs)))
            y.append(class_index(fs))
            rule.append(class_index(rs))
            groups.append(str(ex.get("group") or ex.get("issueId") or ""))
            eids.append(eid)
        except (KeyError, TypeError, ValueError):
            continue
    return (np.array(X).reshape(-1, N_FEATURES), np.array(y, int), np.array(rule, int),
            np.array(groups), np.array(eids))


def _acc(pred, y) -> float | None:
    return float(np.mean(pred == y)) if len(y) else None


def learn(examples: list[dict], base: dict, current: dict | None = None, *,
          prior_strength: float = PRIOR_STRENGTH) -> tuple[dict | None, dict]:
    """Fit a clinic model from clinician-reviewed elements and decide whether to switch it on.

    examples: [{element_id, measurements, rule_score, final_score, group}] where group identifies the
    reviewed drawing (work item), so cross-validation never splits one drawing across train and test.
    Returns (model, report). model is None if there is nothing to learn from.
    """
    X, y, rule, groups, eids = _examples_to_xy(examples)
    uniq = sorted(set(groups.tolist()))
    report: dict = {"reviews": len(uniq), "elements": int(len(y)), "activate": False}
    if len(y) == 0:
        report["reason"] = "No reviewed elements with engine measurements yet."
        return None, report
    current = current if valid_model(current) else base

    def train(idx):
        return fit(X[idx], y[idx], mean=base["mean"], std=base["std"], prior=base,
                   prior_strength=prior_strength / max(1, len(idx)))

    # Grouped k-fold: each reviewed drawing is predicted by a model that never saw it.
    pred_new = np.empty(len(y), int)
    pred_cur = np.argmax(predict_proba(current, X), 1)
    pred_base = np.argmax(predict_proba(base, X), 1)
    k = min(FOLDS, len(uniq))
    if k >= 2:
        rng = np.random.default_rng(0)
        order = rng.permutation(len(uniq))
        fold_of = {uniq[g]: i % k for i, g in enumerate(order)}
        f = np.array([fold_of[g] for g in groups])
        for i in range(k):
            tr, te = f != i, f == i
            p = train(np.nonzero(tr)[0])
            pred_new[te] = np.argmax(predict_proba({**base, **p}, X[te]), 1)
    else:
        pred_new = pred_cur.copy()

    full = train(np.arange(len(y)))
    acc = {"rules": _acc(rule, y), "pretrained": _acc(pred_base, y), "current": _acc(pred_cur, y),
           "retrained": _acc(pred_new, y)}
    per_element = {}
    for e in ELEMENT_IDS:
        s = eids == e
        if s.any():
            per_element[e] = {"n": int(s.sum()), "rules": _acc(rule[s], y[s]), "retrained": _acc(pred_new[s], y[s])}
    report.update({"heldout_agreement": acc, "per_element": per_element})

    if len(uniq) < MIN_REVIEWS_TO_SWITCH:
        report["reason"] = (f"Only {len(uniq)} reviewed drawing(s); the agent keeps its current model until "
                            f"there are at least {MIN_REVIEWS_TO_SWITCH}.")
    elif acc["retrained"] + 1e-9 < max(acc["current"], acc["rules"]):
        report["reason"] = ("The retrained model did not beat the current one on held-out reviews, so the agent "
                            "keeps its current model.")
    else:
        report["activate"] = True
        report["reason"] = (f"Retrained on {len(uniq)} reviewed drawings; held-out agreement "
                            f"{acc['retrained']:.0%} vs {acc['rules']:.0%} for the rules alone.")
    model = make_model(full, model_id=f"clinic-{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')}",
                       source="clinician-reviews",
                       trained_on={"reviews": len(uniq), "elements": int(len(y)), "base": base.get("id")},
                       metrics={"heldout_agreement": acc})
    return model, report
