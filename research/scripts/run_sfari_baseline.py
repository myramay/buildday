"""Milestone 1A: does adding objective measures (resting EEG, reaction-time behavior) to a questionnaire
(SRS-2) improve separation of the dataset's clinician-assigned ASD group from the TD group?

Single site, so site effects cannot be estimated here (reported as such). Outputs results/sfari_asd_baseline.{html,json}.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.stats import mannwhitneyu
from sklearn.metrics import roc_curve

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from constellate_research.datasets import sfari_eeg  # noqa: E402
from constellate_research.features.registry import columns, describe, modality  # noqa: E402
from constellate_research.modeling import evaluate as ev  # noqa: E402
from constellate_research.paths import DERIVED, RESULTS  # noqa: E402
from constellate_research.report import html  # noqa: E402

import matplotlib.pyplot as plt  # noqa: E402

N_REPEATS = 20


def load() -> pd.DataFrame:
    p = sfari_eeg.labelled(sfari_eeg.participants())
    feats = pd.DataFrame([json.loads(f.read_text()) for f in sorted((DERIVED / sfari_eeg.DATASET).glob("*.json"))])
    df = p.merge(feats, on="subject", how="left", suffixes=("", "_f"))
    df["demo_age"], df["demo_sex_male"] = df["age"], df["sex_male"]
    df["q_srs2_total_t"] = df["srs2_total_t"]
    df["beh_cpt_response_style"] = pd.to_numeric(df["cpt_response_style"], errors="coerce")
    return df


def bh(p):
    p = np.asarray(p, float)
    o = np.argsort(p)
    q = p[o] * len(p) / (np.arange(len(p)) + 1)
    q = np.minimum.accumulate(q[::-1])[::-1]
    out = np.empty_like(q)
    out[o] = np.minimum(q, 1)
    return out


def cohens_d(a, b):
    a, b = a[~np.isnan(a)], b[~np.isnan(b)]
    s = np.sqrt(((len(a) - 1) * a.var(ddof=1) + (len(b) - 1) * b.var(ddof=1)) / (len(a) + len(b) - 2))
    return (a.mean() - b.mean()) / s


def main():
    df = load()
    demo = ["demo_age", "demo_sex_male"]
    eeg = columns(df, "eeg")
    beh = columns(df, "beh")
    q = ["q_srs2_total_t"]
    sfari_eeg.check_no_leak(eeg + beh + q + demo)
    has = {"EEG": df[eeg].notna().mean(axis=1) > 0.8, "Behavior": df[["beh_rt_median_ms", "beh_cpt_response_style"]].notna().all(axis=1),
           "Questionnaire": df[q].notna().all(axis=1), "Demographics": df[demo].notna().all(axis=1)}
    avail = pd.DataFrame([{"modality": k, "ASD": int((v & (df.y == 1)).sum()), "TD": int((v & (df.y == 0)).sum())} for k, v in has.items()])
    cc = df[np.logical_and.reduce(list(has.values()))].reset_index(drop=True)
    y, groups = cc["y"].to_numpy(), cc["subject"].to_numpy()

    # Group differences (possible confounds)
    rows = []
    for col, label in [("demo_age", "Age"), ("demo_sex_male", "Male (fraction)"), ("fsiq", "Full-scale IQ"),
                       ("qc_rest_kept_fraction", "EEG epochs kept (QC)"), ("qc_rest_n_bad_channels_mean", "EEG bad channels (QC)"),
                       ("qc_rest_n_epochs", "EEG clean epochs (QC)")]:
        a, b = cc.loc[cc.y == 1, col].astype(float), cc.loc[cc.y == 0, col].astype(float)
        rows.append({"variable": label, "ASD group mean": a.mean(), "TD group mean": b.mean(),
                     "p (Mann-Whitney)": mannwhitneyu(a.dropna(), b.dropna()).pvalue})
    med = cc.groupby("y")["medication"].apply(lambda s: int((~s.isin(["No"]) & s.notna()).sum()))
    confounds = pd.DataFrame(rows)

    sets = {
        "Demographics only": demo,
        "Questionnaire (SRS-2)": demo + q,
        "EEG only": demo + eeg,
        "Behavior only": demo + beh,
        "Questionnaire + EEG": demo + q + eeg,
        "Questionnaire + Behavior": demo + q + beh,
        "Questionnaire + EEG + Behavior": demo + q + eeg + beh,
        "EEG + Behavior (objective only)": demo + eeg + beh,
    }
    res = {k: ev.cross_validate(cc[v], y, groups, k, n_repeats=N_REPEATS) for k, v in sets.items()}
    pairs = [("Questionnaire + EEG", "Questionnaire (SRS-2)"), ("Questionnaire + Behavior", "Questionnaire (SRS-2)"),
             ("Questionnaire + EEG + Behavior", "Questionnaire (SRS-2)"), ("EEG only", "Demographics only"),
             ("Behavior only", "Demographics only"), ("EEG + Behavior (objective only)", "Demographics only")]
    perf, deltas = ev.bootstrap(y, {k: r.oof for k, r in res.items()}, pairs)
    perm = {k: ev.permutation_auroc(cc[sets[k]], y, groups, n_perm=100) for k in ["EEG only", "Behavior only", "EEG + Behavior (objective only)"]}
    perf["permutation p"] = perf["model"].map(lambda k: perm[k][1] if k in perm else np.nan)

    # Univariate markers with FDR
    uni = []
    for f in eeg + beh + q:
        a, b = cc.loc[cc.y == 1, f].to_numpy(float), cc.loc[cc.y == 0, f].to_numpy(float)
        if np.isnan(a).all() or np.isnan(b).all():
            continue
        uni.append({"feature": f, "modality": modality(f), "meaning": describe(f), "cohen_d (ASD−TD)": cohens_d(a, b),
                    "p": mannwhitneyu(a[~np.isnan(a)], b[~np.isnan(b)]).pvalue})
    uni = pd.DataFrame(uni)
    uni["q (FDR)"] = bh(uni["p"])
    uni = uni.reindex(uni["cohen_d (ASD−TD)"].abs().sort_values(ascending=False).index)

    # Explanations for the fused model: mean |contribution| by modality and by feature
    fused = res["Questionnaire + EEG + Behavior"]
    contrib = pd.DataFrame(fused.contributions, columns=fused.features)
    mods = [modality(c) for c in contrib.columns]
    by_mod = pd.DataFrame({
        "total mean |contribution|": contrib.abs().T.groupby(mods).sum().T.mean(),
        "n features": pd.Series(mods).value_counts(),
        "per-feature mean |contribution|": contrib.abs().mean().groupby(mods).mean(),
    }).sort_values("total mean |contribution|", ascending=False)
    top_feat = contrib.abs().mean().sort_values(ascending=False).head(12)
    objective = res["EEG + Behavior (objective only)"]
    oc = pd.DataFrame(objective.contributions, columns=objective.features)
    top_obj = oc.abs().mean().sort_values(ascending=False).head(10)

    # Figures
    fig, ax = plt.subplots(figsize=(5.2, 5))
    for k in ["Questionnaire (SRS-2)", "Questionnaire + EEG + Behavior", "EEG + Behavior (objective only)", "EEG only", "Behavior only"]:
        fpr, tpr, _ = roc_curve(y, res[k].oof)
        ax.plot(fpr, tpr, label=f"{k} ({perf.set_index('model').loc[k, 'auroc']:.2f})")
    ax.plot([0, 1], [0, 1], ":", c="grey")
    ax.set(xlabel="False positive rate", ylabel="True positive rate", title="Out-of-fold ROC (same subjects)")
    ax.legend(fontsize=7.5, loc="lower right")
    roc = html.fig_png(fig)
    fig, ax = plt.subplots(figsize=(6.5, 3))
    d = deltas.iloc[::-1]
    ax.errorbar(d["delta_auroc"], range(len(d)), xerr=[d["delta_auroc"] - d["lo"], d["hi"] - d["delta_auroc"]], fmt="o", c="#172140")
    ax.axvline(0, c="grey", ls=":")
    ax.set_yticks(range(len(d)), d["comparison"], fontsize=8)
    ax.set_xlabel("Difference in AUROC (95% bootstrap CI)")
    forest = html.fig_png(fig)

    # Example per-subject cards (illustrative, no identifiers): one from each group, closest to the boundary
    spread = np.percentile(objective.oof_runs, [5, 95], axis=0)
    cards = ""
    for grp, name in [(1, "ASD group"), (0, "TD group")]:
        idx = np.where(y == grp)[0]
        i = idx[np.argmin(np.abs(objective.oof[idx] - 0.5))]
        c = oc.iloc[i]
        top = c.reindex(c.abs().sort_values(ascending=False).index).head(5)
        lis = "".join(f"<li>{describe(f)}: {'raises' if v > 0 else 'lowers'} the estimate ({v:+.2f} log-odds)</li>" for f, v in top.items())
        cards += (f"<div class=card><b>Example, dataset {name}</b> (objective-only model, out-of-fold)<br>"
                  f"Marker estimate: {objective.oof[i]:.2f} (range across 20 resplits {spread[0, i]:.2f}–{spread[1, i]:.2f})"
                  f"<ul>{lis}</ul></div>")

    n_asd, n_td = int(y.sum()), int((1 - y).sum())
    summary = {
        "dataset": "OpenNeuro ds006780 (SFARI_EEG, CC0)", "task": "dataset ASD group vs TD group",
        "n_complete_case": {"ASD": n_asd, "TD": n_td}, "site_effects": "not estimable: single site",
        "cv": f"StratifiedGroupKFold by subject, 5 folds x {N_REPEATS} repeats, nested C",
        "performance": perf.to_dict("records"), "comparisons": deltas.to_dict("records"),
        "modality_contribution_fused": by_mod.to_dict("index"),
        "top_single_feature_markers": uni.head(15).to_dict("records"),
    }
    RESULTS.mkdir(exist_ok=True)
    (RESULTS / "sfari_asd_baseline.json").write_text(json.dumps(summary, indent=2, default=float))
    perf_show = perf[["model", "n", "auroc", "auroc_lo", "auroc_hi", "balanced_accuracy", "balanced_accuracy_lo", "balanced_accuracy_hi", "brier", "permutation p"]]
    pf = perf.set_index("model")
    dl = deltas.set_index("comparison")
    def ci(k):
        return f"{pf.loc[k, 'auroc']:.2f} (95% CI {pf.loc[k, 'auroc_lo']:.2f}–{pf.loc[k, 'auroc_hi']:.2f})"
    def dci(k):
        return f"{dl.loc[k, 'delta_auroc']:+.3f} (95% CI {dl.loc[k, 'lo']:+.3f} to {dl.loc[k, 'hi']:+.3f})"
    bottom = ("<ul>"
              f"<li>Questionnaire (SRS-2) + age/sex: AUROC {ci('Questionnaire (SRS-2)')}.</li>"
              f"<li>Adding EEG and behavior to the questionnaire: ΔAUROC {dci('Questionnaire + EEG + Behavior vs Questionnaire (SRS-2)')}.</li>"
              f"<li>Objective measures alone: EEG {ci('EEG only')}, behavior {ci('Behavior only')}, "
              f"EEG + behavior {ci('EEG + Behavior (objective only)')}; demographics alone {ci('Demographics only')}.</li>"
              "<li>Read the confidence intervals, not the point estimates: an interval that includes 0 (for differences) or 0.5 "
              "(for AUROC) means this sample cannot show a benefit.</li></ul>")
    sections = [
        ("Bottom line", bottom),
        ("Question", f"<p>On the same {n_asd + n_td} children (dataset ASD group {n_asd}, TD group {n_td}), does adding objective measures "
                     "(resting EEG and reaction-time behavior) to a parent questionnaire (SRS-2) improve separation of the dataset's "
                     "clinician-assigned groups? Every model also includes age and sex.</p>"
                     "<p class=note>Data: OpenNeuro ds006780 (SFARI_EEG multi-paradigm, CC0), one site (Bronx, NY). Siblings excluded. "
                     "ADOS excluded from all features because it is part of how the ASD group was assigned and is missing for TD. "
                     f"Evaluation: subject-grouped stratified 5-fold CV repeated {N_REPEATS} times, all preprocessing and the "
                     "regularisation strength fit inside training folds; 95% CIs by bootstrapping subjects (2,000 resamples).</p>"),
        ("Data available", html.table(avail, "{:.0f}") + "<p class=note>Main analysis uses children with all modalities (complete cases).</p>"),
        ("Results", html.table(perf_show) + roc),
        ("Does adding objective measures help?", html.table(deltas) + forest +
         "<p class=note>Paired bootstrap on the same children. <i>p_not_better</i> = share of resamples where the first model's "
         "AUROC was not higher.</p>"),
        ("Site effects", "<p>Not estimable: all data come from one site. Leave-one-site-out evaluation and site-predictability "
                         "checks are implemented (<code>evaluate.leave_one_site_out</code>, <code>evaluate.site_predictability</code>) "
                         "and run in milestone 1B (HBN, 4 sites).</p>"),
        ("Possible confounds", html.table(confounds) + f"<p class=note>Children on medication: ASD group {med.get(1, 0)}, "
                               f"TD group {med.get(0, 0)}. IQ is not a model feature.</p>"),
        ("Which signals drive the models", "<p>Fused model, mean absolute contribution to the log-odds by modality:</p>" +
         html.table(by_mod.reset_index().rename(columns={"index": "modality"})) +
         "<p class=note>Totals grow with the number of features; EEG has many more features than the other modalities, "
         "so compare the per-feature column. Contributions describe how this regularised model uses each signal, "
         "not causal effects.</p>" +
         "<p>Objective-only model, top features:</p>" +
         html.table(pd.DataFrame({"feature": top_obj.index, "meaning": [describe(f) for f in top_obj.index], "mean |contribution|": top_obj.values}))),
        ("Single-feature markers (group differences)", html.table(uni.head(15)) +
         "<p class=note>Cohen's d with Mann-Whitney p and Benjamini-Hochberg FDR q across all tested features.</p>"),
        ("What a clinician-facing explanation looks like", cards),
        ("Limitations", "<ul><li>Small single-site sample: wide confidence intervals, no site generalisation.</li>"
                        "<li>The SRS-2 measures the same construct the groups were selected on, so the questionnaire baseline is close to "
                        "a ceiling; objective measures cannot show large gains here.</li>"
                        "<li>Groups may differ in IQ, age, sex and EEG data quality (see confounds).</li>"
                        "<li>Simple automatic EEG cleaning (no ICA); eyes-open rest only (6 × 1 min).</li></ul>"),
    ]
    (RESULTS / "sfari_asd_baseline.html").write_text(html.page("Milestone 1A · Multimodal baseline on SFARI_EEG (ds006780)", sections))
    print(perf_show.to_string(index=False))
    print(deltas.to_string(index=False))
    print(by_mod)
    print(confounds.to_string(index=False))


if __name__ == "__main__":
    main()
