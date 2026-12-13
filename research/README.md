# Constellate research pipeline

> **Research use only.** Everything here estimates statistical markers on public research datasets. It is
> clinical decision support research, not a diagnosis, and none of it is clinically validated. Clinicians make
> all clinical decisions.

This is the research arm of Constellate: a multimodal pipeline for pediatric neurodevelopmental research. It
combines resting EEG, behavioral and cognitive measures, CV-scored assessments (later) and clinical
questionnaires. It is a self-contained Python project. It does not touch the Next.js app at the repository root.

Rules for working here: [CLAUDE.md](CLAUDE.md). Dataset licenses and access routes: [DATA_SOURCES.md](DATA_SOURCES.md).

## Architecture

```
constellate_research/
  datasets/   per-dataset access: OpenNeuro S3 streaming, participant tables, label-leak guards
  ingest/     per-modality loading and cleaning (EEG: MNE, filtering, bad channels, epochs, PSD)
  features/   interpretable features, each with a plain-language description
                eeg.py       regional band power, theta/beta, aperiodic offset/exponent (specparam), alpha peak
                behavior.py  reaction-time median/variability, misses, anticipations, false alarms, multisensory gain
                registry.py  modality of every feature + descriptions
  modeling/   leakage-safe evaluation: subject-grouped nested CV, leave-one-site-out, site predictability,
              paired bootstrap CIs, permutation tests, calibration, per-subject contributions
  report/     HTML report with the research-use disclaimer on every page
scripts/      one script per milestone step (build features, run baseline)
results/      aggregate outputs only (no participant-level rows)
data/         git-ignored: raw downloads (deleted after processing), per-subject features, cleaned spectra
```

The pipeline is fusion by concatenation: an L2 logistic regression on z-scored features. This is a deliberate
baseline, chosen because every prediction decomposes exactly into per-feature and per-modality contributions
(z × coefficient, in log-odds). That decomposition is what a clinician-facing "why" card shows. More flexible
models have to beat this baseline on the same splits before they are used.

## Running it

```bash
cd research
uv venv --python 3.11 .venv && uv pip install -e '.[test]'
.venv/bin/python -m pytest -q                               # unit tests (synthetic signals, leakage guards)
.venv/bin/python scripts/build_sfari_features.py --workers 3 # streams ds006780 one subject at a time (~40 min)
.venv/bin/python scripts/run_sfari_baseline.py               # writes results/sfari_asd_baseline.{html,json}
```

Raw files are deleted as soon as each subject is processed. `data/` stays under about 5 MB.

## Milestone 1A: SFARI_EEG (OpenNeuro ds006780, CC0)

**Question:** on the same children, does adding resting EEG and reaction-time behavior to a parent questionnaire
(SRS-2) improve separation of the dataset's clinician-assigned ASD and TD groups?

**Design:**
- 88 complete-case children (dataset ASD group 51, TD group 37), one site. Siblings were excluded.
- Every model includes age and sex.
- ADOS is excluded because it is part of how the ASD group was assigned.
- Evaluation: subject-grouped stratified 5-fold CV, repeated 20 times. Imputation, scaling and the
  regularisation strength are fit inside the training folds.
- 95% CIs come from bootstrapping subjects, with paired comparisons on the same children.
- 106 of 107 recordings processed. One failed on a channel-count mismatch and is excluded.

| Model (all + age, sex) | AUROC (95% CI) | Balanced accuracy (95% CI) |
|---|---|---|
| Demographics only | 0.64 (0.51–0.75) | 0.63 (0.52–0.72) |
| Questionnaire (SRS-2) | **0.98 (0.95–1.00)** | 0.90 (0.84–0.96) |
| EEG only | 0.57 (0.45–0.68), permutation p = 0.17 | 0.61 (0.50–0.71) |
| Behavior only | 0.66 (0.53–0.78), permutation p = 0.03 | 0.67 (0.57–0.77) |
| EEG + behavior (objective only) | 0.56 (0.44–0.68), permutation p = 0.32 | 0.51 (0.40–0.61) |
| Questionnaire + EEG + behavior | 0.94 (0.87–0.98) | 0.86 (0.78–0.93) |

| Paired comparison | ΔAUROC (95% CI) |
|---|---|
| Questionnaire + EEG + behavior vs questionnaire | −0.041 (−0.092 to −0.001) |
| Questionnaire + EEG vs questionnaire | −0.054 (−0.116 to −0.005) |
| Questionnaire + behavior vs questionnaire | −0.013 (−0.040 to +0.008) |
| Behavior only vs demographics only | +0.028 (−0.089 to +0.148) |
| EEG only vs demographics only | −0.067 (−0.191 to +0.060) |

**What this shows:**
- **No added value from the objective measures on this dataset.** The SRS-2 already separates the groups almost
  perfectly. That is expected: it measures the same construct the groups were selected on, so it sits near a
  ceiling. Adding 60 EEG features to 88 children adds noise and slightly lowers AUROC.
- **Behavior carries a weak signal on its own** (AUROC 0.66, permutation p = 0.03), but its CI overlaps
  demographics alone. Sex differs strongly between the groups (78% vs 51% male), so demographics are a real
  confound.
- **Resting EEG alone is not distinguishable from chance** here (AUROC 0.57, CI includes 0.5).
- **Strongest single-feature EEG differences:** higher relative delta power over temporal and central scalp in
  the ASD group (Cohen's d ≈ 0.5, uncorrected p ≈ 0.02). Neither survives FDR correction (q = 0.47).
- **Other confounds:** the groups also differ in full-scale IQ (95 vs 104, p = 0.04). EEG data quality was similar
  (epochs kept 83% vs 84%).
- **Site effects:** not estimable, because all data come from one site. Leave-one-site-out and
  site-predictability checks are implemented and tested, and run in 1B.

This is the honest baseline. It tells us where objective measures should be tested: dimensional outcomes and
cases a questionnaire handles poorly, not ASD-vs-TD where the questionnaire is near-definitional.

The full report, with ROC curves, forest plot, confound table, feature contributions and example explanation
cards, is in [results/sfari_asd_baseline.html](results/sfari_asd_baseline.html).

## Next

- **1B, HBN-EEG R1–R11 (CC-BY-SA, about 3,000 children, 4 sites):** predict CBCL-derived attention and
  externalizing scores from EEG and task behavior, against a demographics baseline. Run leave-one-site-out and
  site-predictability checks, and validate across datasets.
- **1C, HBN clinician-assigned labels:** only after the data use agreement is approved. See DATA_SOURCES.md.
- **Later:** CV-scored assessments from the Constellate app as a modality, ICA-based EEG cleaning, harmonisation
  (ComBat, fit inside folds) once there is more than one site.
