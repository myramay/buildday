"""Feature sets by modality, and human-readable descriptions for reports."""
from __future__ import annotations

from .behavior import DESCRIPTIONS as BEH
from .eeg import describe as describe_eeg

QUESTIONNAIRE = {"q_srs2_total_t": "SRS-2 total T-score (parent-reported social responsiveness)"}
DEMOGRAPHIC = {"demo_age": "Age (years)", "demo_sex_male": "Sex (1 = male)"}


def modality(feature: str) -> str:
    return {"eeg": "EEG", "beh": "Behavior", "q": "Questionnaire", "demo": "Demographics"}.get(feature.split("_")[0], "Other")


def describe(feature: str) -> str:
    if feature.startswith("eeg_"):
        return describe_eeg(feature)
    return {**BEH, **QUESTIONNAIRE, **DEMOGRAPHIC}.get(feature, feature)


def columns(df, *prefixes: str, drop_qc: bool = True) -> list[str]:
    cols = [c for c in df.columns if c.split("_")[0] in prefixes]
    if drop_qc:
        cols = [c for c in cols if not c.endswith("_fit_r2") and c != "beh_n_trials"]
    return cols
