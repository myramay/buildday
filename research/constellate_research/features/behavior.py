"""Behavioral features from a simple audiovisual reaction-time task (event logs only).

For each stimulus, the first button press 100-1500 ms after onset is its response. Presses earlier than 100 ms
are anticipations; presses not following any stimulus are false alarms. Features: median RT per modality,
RT variability (SD and coefficient of variation), miss rate, anticipation rate and the multisensory gain
(how much faster audiovisual responses are than the faster single modality).
"""
from __future__ import annotations

import numpy as np
import pandas as pd

STIM = {"Auditory_stim": "A", "Visual_stim": "V", "Audiovisual_stim": "AV"}
MIN_RT, MAX_RT = 0.100, 1.500


def reaction_time_features(events: pd.DataFrame) -> dict[str, float]:
    ev = events.sort_values("onset")
    stims = ev[ev["trial_type"].isin(STIM)]
    presses = ev.loc[ev["trial_type"] == "Response_button", "onset"].to_numpy()
    if len(stims) < 20:
        return {}
    rts = {m: [] for m in STIM.values()}
    misses = anticip = 0
    used = np.zeros(len(presses), bool)
    for onset, tt in zip(stims["onset"], stims["trial_type"]):
        d = presses - onset
        early = np.where((d >= 0) & (d < MIN_RT))[0]
        ok = np.where((d >= MIN_RT) & (d <= MAX_RT) & ~used)[0]
        if len(early):
            anticip += 1
            used[early] = True
        if len(ok):
            used[ok[0]] = True
            rts[STIM[tt]].append(d[ok[0]])
        else:
            misses += 1
    allrt = np.concatenate([np.asarray(v) for v in rts.values()]) * 1000
    n = len(stims)
    out = {
        "beh_rt_median_ms": float(np.median(allrt)) if len(allrt) else np.nan,
        "beh_rt_sd_ms": float(np.std(allrt, ddof=1)) if len(allrt) > 2 else np.nan,
        "beh_rt_cv": float(np.std(allrt, ddof=1) / np.mean(allrt)) if len(allrt) > 2 else np.nan,
        "beh_miss_rate": misses / n,
        "beh_anticipation_rate": anticip / n,
        "beh_false_alarm_rate": float((~used).sum() / n),
    }
    med = {m: (np.median(v) * 1000 if len(v) >= 5 else np.nan) for m, v in rts.items()}
    for m, v in med.items():
        out[f"beh_rt_{m.lower()}_ms"] = float(v)
    out["beh_multisensory_gain_ms"] = float(min(med["A"], med["V"]) - med["AV"])
    out["beh_n_trials"] = float(n)
    return out


DESCRIPTIONS = {
    "beh_rt_median_ms": "Typical reaction time to simple sounds and flashes (ms)",
    "beh_rt_sd_ms": "Trial-to-trial variability of reaction time (ms)",
    "beh_rt_cv": "Reaction-time variability relative to speed",
    "beh_miss_rate": "Share of stimuli with no response",
    "beh_anticipation_rate": "Share of stimuli answered too fast to be a reaction (<100 ms)",
    "beh_false_alarm_rate": "Button presses not linked to any stimulus, per stimulus",
    "beh_rt_a_ms": "Median reaction time to sounds (ms)",
    "beh_rt_v_ms": "Median reaction time to flashes (ms)",
    "beh_rt_av_ms": "Median reaction time to sound+flash together (ms)",
    "beh_multisensory_gain_ms": "Speed-up when sound and flash come together (ms)",
    "beh_cpt_response_style": "CPT response style T-score (cautious vs impulsive responding)",
}
