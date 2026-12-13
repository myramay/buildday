"""Leakage-safe evaluation.

* Splits are grouped by subject (StratifiedGroupKFold) and can be grouped by site (leave-one-site-out).
* Every learned step (imputation, scaling, regularisation strength) lives in one sklearn Pipeline that is
  fit on the training fold only; the inner CV that picks C runs inside the training fold (nested CV).
* Out-of-fold probabilities are averaged over repeated splits; CIs come from bootstrapping subjects.
* Model comparisons are paired: the same bootstrap resample of the same subjects is scored for both models.
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd
import os

from joblib import Parallel, delayed
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegressionCV
from sklearn.metrics import balanced_accuracy_score, brier_score_loss, roc_auc_score
from sklearn.model_selection import StratifiedGroupKFold, StratifiedKFold
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler


N_JOBS = int(os.environ.get("CONSTELLATE_JOBS", "-1"))


def make_model(seed: int = 0) -> Pipeline:
    """Interpretable baseline: median imputation + z-scoring + L2 logistic regression with nested-CV C."""
    return Pipeline([
        ("impute", SimpleImputer(strategy="median", keep_empty_features=True)),
        ("scale", StandardScaler()),
        ("clf", LogisticRegressionCV(Cs=np.logspace(-3, 2, 11), cv=StratifiedKFold(5, shuffle=True, random_state=seed),
                                     scoring="roc_auc", max_iter=5000, class_weight="balanced",
                                     l1_ratios=(0.0,), use_legacy_attributes=True)),
    ])


@dataclass
class CVResult:
    name: str
    features: list[str]
    oof: np.ndarray            # mean out-of-fold P(y=1) per subject over repeats
    oof_runs: np.ndarray       # (n_repeats, n_subjects)
    contributions: np.ndarray  # mean out-of-fold per-feature contribution to the log-odds, (n_subjects, n_features)


def assert_disjoint(train_groups, test_groups) -> None:
    overlap = set(np.asarray(train_groups)) & set(np.asarray(test_groups))
    if overlap:
        raise AssertionError(f"subject/site leakage between train and test: {sorted(overlap)[:5]}")


def cross_validate(X: pd.DataFrame, y: np.ndarray, groups: np.ndarray, name: str, n_splits: int = 5,
                   n_repeats: int = 20, seed: int = 0) -> CVResult:
    Xv = X.to_numpy(float)
    n, p = Xv.shape
    tasks = []
    for r in range(n_repeats):
        cv = StratifiedGroupKFold(n_splits=n_splits, shuffle=True, random_state=seed + r)
        for tr, te in cv.split(Xv, y, groups):
            assert_disjoint(groups[tr], groups[te])
            tasks.append((r, tr, te))

    def _fit(r, tr, te):
        m = make_model(seed + r).fit(Xv[tr], y[tr])
        return r, te, m.predict_proba(Xv[te])[:, 1], m[:-1].transform(Xv[te]) * m[-1].coef_[0]

    runs = np.full((n_repeats, n), np.nan)
    contrib = np.zeros((n, p))
    counts = np.zeros(n)
    for r, te, prob, c in Parallel(n_jobs=N_JOBS)(delayed(_fit)(*t) for t in tasks):
        runs[r, te] = prob
        contrib[te] += c
        counts[te] += 1
    return CVResult(name, list(X.columns), runs.mean(0), runs, contrib / counts[:, None])


def leave_one_site_out(X: pd.DataFrame, y: np.ndarray, sites: np.ndarray, name: str) -> pd.DataFrame:
    """Train on all sites but one, test on the held-out site. Needs >= 2 sites."""
    rows = []
    Xv = X.to_numpy(float)
    for s in np.unique(sites):
        te = sites == s
        tr = ~te
        assert_disjoint(sites[tr], sites[te])
        if len(np.unique(y[te])) < 2 or len(np.unique(y[tr])) < 2:
            continue
        p = make_model().fit(Xv[tr], y[tr]).predict_proba(Xv[te])[:, 1]
        rows.append({"model": name, "held_out_site": s, "n": int(te.sum()), "auroc": roc_auc_score(y[te], p)})
    return pd.DataFrame(rows)


def site_predictability(X: pd.DataFrame, sites: np.ndarray) -> float | None:
    """How well features identify the site (balanced accuracy); high values mean strong site effects."""
    if len(np.unique(sites)) < 2:
        return None
    from sklearn.model_selection import cross_val_predict
    from sklearn.linear_model import LogisticRegression
    pipe = Pipeline([("impute", SimpleImputer(strategy="median")), ("scale", StandardScaler()),
                     ("clf", LogisticRegression(max_iter=5000, class_weight="balanced"))])
    pred = cross_val_predict(pipe, X.to_numpy(float), sites, cv=StratifiedKFold(5, shuffle=True, random_state=0))
    return float(balanced_accuracy_score(sites, pred))


def metrics(y, p) -> dict[str, float]:
    return {"auroc": roc_auc_score(y, p), "balanced_accuracy": balanced_accuracy_score(y, p >= 0.5),
            "brier": brier_score_loss(y, p)}


def bootstrap(y, preds: dict[str, np.ndarray], pairs: list[tuple[str, str]], n_boot: int = 2000, seed: int = 0):
    """95% percentile CIs for each model's metrics and for paired AUROC differences."""
    rng = np.random.default_rng(seed)
    y = np.asarray(y)
    n = len(y)
    per = {k: {m: [] for m in ("auroc", "balanced_accuracy", "brier")} for k in preds}
    diffs = {f"{a} − {b}": [] for a, b in pairs}
    for _ in range(n_boot):
        i = rng.integers(0, n, n)
        if len(np.unique(y[i])) < 2:
            continue
        auc = {}
        for k, p in preds.items():
            mm = metrics(y[i], p[i])
            auc[k] = mm["auroc"]
            for m, v in mm.items():
                per[k][m].append(v)
        for a, b in pairs:
            diffs[f"{a} − {b}"].append(auc[a] - auc[b])
    rows = []
    for k, p in preds.items():
        point = metrics(y, p)
        row = {"model": k, "n": n}
        for m in point:
            lo, hi = np.percentile(per[k][m], [2.5, 97.5])
            row[m] = point[m]
            row[f"{m}_lo"], row[f"{m}_hi"] = lo, hi
        rows.append(row)
    drows = []
    for (a, b) in pairs:
        d = np.asarray(diffs[f"{a} − {b}"])
        point = roc_auc_score(y, preds[a]) - roc_auc_score(y, preds[b])
        lo, hi = np.percentile(d, [2.5, 97.5])
        drows.append({"comparison": f"{a} vs {b}", "delta_auroc": point, "lo": lo, "hi": hi,
                      "p_not_better": float(np.mean(d <= 0))})
    return pd.DataFrame(rows), pd.DataFrame(drows)


def permutation_auroc(X: pd.DataFrame, y: np.ndarray, groups: np.ndarray, n_perm: int = 100, seed: int = 0) -> tuple[float, float]:
    """Observed out-of-fold AUROC (5 repeats) and a label-permutation p-value."""
    obs = roc_auc_score(y, cross_validate(X, y, groups, "obs", n_repeats=5, seed=seed).oof)
    rng = np.random.default_rng(seed)
    null = []
    for k in range(n_perm):
        yp = rng.permutation(y)
        null.append(roc_auc_score(yp, cross_validate(X, yp, groups, "perm", n_repeats=1, seed=seed + 1000 + k).oof))
    return obs, float((1 + np.sum(np.asarray(null) >= obs)) / (1 + n_perm))


def calibration_table(y, p, bins: int = 5) -> pd.DataFrame:
    edges = np.quantile(p, np.linspace(0, 1, bins + 1))
    idx = np.clip(np.searchsorted(edges, p, side="right") - 1, 0, bins - 1)
    return pd.DataFrame([{"bin": b + 1, "mean_predicted": p[idx == b].mean(), "observed_rate": y[idx == b].mean(),
                          "n": int((idx == b).sum())} for b in range(bins) if (idx == b).any()])
