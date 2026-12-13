"""OpenNeuro ds006780 (SFARI_EEG multi-paradigm, CC0): participants, labels and per-subject files.

Labels are the dataset's clinician-assigned groups (ASD / TD). Siblings are excluded from the classification task.
ADOS is part of how the ASD group was assigned (and only exists for ASD), so it is never a feature.
"""
from __future__ import annotations

import io
from pathlib import Path

import numpy as np
import pandas as pd

from . import openneuro

DATASET = "ds006780"
LICENSE = "CC0"
SITE = "single-site (Bronx, NY)"
LABEL_COLUMN = "group"
POSITIVE, NEGATIVE = "ASD", "TD"
# Columns that encode or were used to assign the label, or are only measured in one group.
LABEL_LEAKING = ["ados_css", "ados_css_dup", "group", "diagnosis"]


def participants() -> pd.DataFrame:
    raw = openneuro._get(f"{openneuro.BUCKET}/{DATASET}/participants.tsv").decode("utf-8-sig")
    df = pd.read_csv(io.StringIO(raw), sep="\t", na_values=["n/a", "NAN", "NaN", ""])
    df = df.rename(columns={"participant_id": "subject"})
    for c in ["age", "fsiq", "srs2_total_t", "mabc_total_ss", "cpt_response_style"]:
        df[c] = pd.to_numeric(df[c], errors="coerce")
    df["sex_male"] = df["sex"].map({"m": 1.0, "f": 0.0})
    df["site"] = "ds006780"
    df["dataset"] = DATASET
    return df


def labelled(df: pd.DataFrame) -> pd.DataFrame:
    """ASD vs TD only; y = 1 for the dataset's ASD group."""
    d = df[df[LABEL_COLUMN].isin([POSITIVE, NEGATIVE])].copy()
    d["y"] = (d[LABEL_COLUMN] == POSITIVE).astype(int)
    return d


def subject_keys(subject: str) -> list[tuple[str, int]]:
    return openneuro.list_keys(f"{DATASET}/{subject}/")


def task_files(keys: list[tuple[str, int]], task: str, suffix: str) -> list[str]:
    return sorted(k for k, _ in keys if f"_task-{task}_" in k and k.endswith(suffix))


def check_no_leak(columns) -> None:
    bad = [c for c in columns if c in LABEL_LEAKING]
    if bad:
        raise ValueError(f"label-leaking columns used as features: {bad}")


__all__ = ["participants", "labelled", "subject_keys", "task_files", "check_no_leak", "DATASET", "np", "Path"]
