"""Interpretable resting-EEG features from a power spectrum.

Per scalp region: relative band power (delta, theta, alpha, beta, low gamma), the theta/beta ratio,
the aperiodic (1/f) exponent and offset, and the individual alpha peak frequency and height (specparam).
Each feature has a plain-language description so a clinician-facing report can explain it.
"""
from __future__ import annotations

import numpy as np
from specparam import SpectralModel

BANDS = {"delta": (1, 4), "theta": (4, 8), "alpha": (8, 13), "beta": (13, 30), "gamma": (30, 45)}
FIT_RANGE = (2.0, 40.0)


def region_of(ch: str) -> str | None:
    c = ch.upper()
    if c.startswith(("FP", "AF", "F")) and not c.startswith("FC") and not c.startswith("FT"):
        return "frontal"
    if c.startswith(("FT", "T")) and not c.startswith("TP"):
        return "temporal"
    if c.startswith(("FC", "C")) and not c.startswith("CP"):
        return "central"
    if c.startswith(("CP", "P", "TP")) and not c.startswith("PO"):
        return "parietal"
    if c.startswith(("PO", "O", "I")):
        return "occipital"
    return None


REGIONS = ["frontal", "central", "temporal", "parietal", "occipital"]


def _band(freqs, psd, lo, hi):
    """Band power as a Riemann sum over [lo, hi): bands tile the 1-45 Hz range exactly, so relative powers sum to 1."""
    m = (freqs >= lo) & (freqs < hi)
    return psd[..., m].sum(axis=-1) * float(np.median(np.diff(freqs)))


def spectral_features(freqs: np.ndarray, psd: np.ndarray, ch_names: list[str]) -> dict[str, float]:
    out: dict[str, float] = {}
    if psd.size == 0:
        return out
    groups = {r: [i for i, c in enumerate(ch_names) if region_of(c) == r] for r in REGIONS}
    groups["global"] = list(range(len(ch_names)))
    for r, idx in groups.items():
        if not idx:
            continue
        p = psd[idx].mean(axis=0)
        total = _band(freqs, p, 1, 45)
        bp = {b: _band(freqs, p, lo, hi) for b, (lo, hi) in BANDS.items()}
        for b, v in bp.items():
            out[f"eeg_{r}_rel_{b}"] = float(v / total)
        out[f"eeg_{r}_theta_beta"] = float(np.log(bp["theta"] / bp["beta"]))
        m = SpectralModel(peak_width_limits=(1.0, 8.0), max_n_peaks=6, aperiodic_mode="fixed", verbose=False)
        try:
            m.fit(freqs, p * 1e12, list(FIT_RANGE))  # V^2/Hz -> uV^2/Hz
            off, exp = m.get_params("aperiodic")
            out[f"eeg_{r}_aperiodic_offset"] = float(off)
            out[f"eeg_{r}_aperiodic_exponent"] = float(exp)
            peaks = np.atleast_2d(m.get_params("peak"))
            alpha = [pk for pk in peaks if pk.size == 3 and 7.0 <= pk[0] <= 14.0]
            if alpha:
                best = max(alpha, key=lambda pk: pk[1])
                out[f"eeg_{r}_alpha_peak_freq"] = float(best[0])
                out[f"eeg_{r}_alpha_peak_power"] = float(best[1])
            else:
                out[f"eeg_{r}_alpha_peak_freq"] = np.nan
                out[f"eeg_{r}_alpha_peak_power"] = 0.0
            out[f"eeg_{r}_fit_r2"] = float(m.get_metrics("gof"))
        except Exception:
            for k in ("aperiodic_offset", "aperiodic_exponent", "alpha_peak_freq", "alpha_peak_power", "fit_r2"):
                out[f"eeg_{r}_{k}"] = np.nan
    return out


def describe(feature: str) -> str:
    """Plain-language explanation of an EEG feature name."""
    parts = feature.split("_")
    if len(parts) < 3 or parts[0] != "eeg":
        return feature
    region, rest = parts[1], "_".join(parts[2:])
    where = "across the whole scalp" if region == "global" else f"over {region} scalp"
    text = {
        "theta_beta": "ratio of slow (theta) to fast (beta) activity, log scale",
        "aperiodic_exponent": "steepness of the background 1/f spectrum (often linked to excitation/inhibition balance)",
        "aperiodic_offset": "overall broadband power of the background spectrum",
        "alpha_peak_freq": "frequency of the individual alpha rhythm (Hz)",
        "alpha_peak_power": "height of the alpha rhythm above background",
        "fit_r2": "quality of the spectral model fit (QC)",
    }.get(rest)
    if text is None and rest.startswith("rel_"):
        b = rest[4:]
        lo, hi = BANDS[b]
        text = f"share of power in the {b} band ({lo}-{hi} Hz)"
    return f"Resting EEG {where}: {text}"
