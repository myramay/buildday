# Research pipeline rules (apply to everything under `research/`)

These rules take precedence over the repository-level Codegeist rules for files in `research/`.

## Framing
- Research use only / clinical decision support. Outputs are **markers** and **estimates** with uncertainty, never a diagnosis.
- The word "diagnosis" may appear only when it refers to a dataset's clinician-assigned labels (for example "the dataset's clinician-assigned ASD group"). Never use it for anything our code outputs.
- No claims of clinical validity. Every report states the dataset, N, sites and that results are not clinically validated.

## Data
- Raw and derived participant-level data live in `research/data/` (git-ignored). Never commit EEG files, participant tables or per-subject features.
- Record every dataset's license and access route in `DATA_SOURCES.md` before using it. Respect each license:
  non-commercial datasets (MIPDB, ADHD-200, ABIDE) are for benchmarking only and must never train a model intended for product use.
- Anything behind a data use agreement (HBN phenotype, ABCD, ...) is used only under that agreement and is never pushed anywhere.

## Evaluation
- Split by subject, and by site where a site exists. No subject may appear in both train and test, ever.
- Everything that learns from data (imputation, scaling, harmonisation, feature selection, hyper-parameters) is fit inside training folds only.
- Exclude features that are part of how the labels were assigned (for example ADOS for the ASD group).
- Report AUROC / balanced accuracy / Brier with 95% bootstrap CIs, compare models on the same subjects, report site effects, and report group differences in age, sex and IQ.
- Prefer interpretable models; every per-subject output carries per-feature and per-modality contributions.

## Environment
- `cd research && uv venv --python 3.11 .venv && uv pip install -e '.[test]'`
- Disk is tight: stream one subject at a time, keep features, delete raw files.
