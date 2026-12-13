"""EEG ingestion: load one recording, clean it conservatively and return a power spectrum.

Deliberately simple and fully automatic so it can run per subject while streaming:
EEG channels only, standard montage, 1-45 Hz band-pass + line-noise notch, robust bad-channel detection
(flat or extreme variance, interpolated), average reference, 2 s epochs with peak-to-peak rejection, Welch PSD.
QC numbers are returned so they can be reported and used as exclusion criteria.
"""
from __future__ import annotations

from dataclasses import dataclass, field

import mne
import numpy as np

mne.set_log_level("ERROR")


@dataclass
class Spectrum:
    freqs: np.ndarray
    psd: np.ndarray          # (n_channels, n_freqs), V^2/Hz
    ch_names: list[str]
    qc: dict = field(default_factory=dict)


def load_raw(path, montage: str = "biosemi64") -> mne.io.BaseRaw:
    path = str(path)
    if path.endswith(".bdf"):
        raw = mne.io.read_raw_bdf(path, preload=True)
    elif path.endswith(".vhdr"):
        raw = mne.io.read_raw_brainvision(path, preload=True)
    elif path.endswith(".set"):
        raw = mne.io.read_raw_eeglab(path, preload=True)
    else:
        raw = mne.io.read_raw(path, preload=True)
    raw.pick("eeg", exclude=[c for c in raw.ch_names if c.upper().startswith(("EXG", "STATUS"))])
    try:
        raw.set_montage(montage, on_missing="ignore")
    except ValueError:
        pass
    return raw


def bad_channels(raw: mne.io.BaseRaw, z_thresh: float = 4.0) -> list[str]:
    x = raw.get_data()
    sd = x.std(axis=1)
    flat = sd < 1e-7
    logsd = np.log(np.where(flat, np.nan, sd))
    med = np.nanmedian(logsd)
    mad = np.nanmedian(np.abs(logsd - med)) * 1.4826 or 1e-9
    z = np.abs(logsd - med) / mad
    return [raw.ch_names[i] for i in range(len(sd)) if flat[i] or z[i] > z_thresh]


def spectrum(raw: mne.io.BaseRaw, line_freq: float = 60.0, epoch_s: float = 2.0, ptp_uv: float = 250.0,
             fmin: float = 1.0, fmax: float = 45.0) -> Spectrum:
    raw = raw.copy()
    raw.filter(1.0, 45.0, fir_design="firwin")
    raw.notch_filter([line_freq], fir_design="firwin")
    bads = bad_channels(raw)
    raw.info["bads"] = bads
    if bads and len(bads) < len(raw.ch_names) // 4:
        raw.interpolate_bads(reset_bads=True)
    raw.set_eeg_reference("average")
    epochs = mne.make_fixed_length_epochs(raw, duration=epoch_s, preload=True)
    n_all = len(epochs)
    epochs.drop_bad(reject={"eeg": ptp_uv * 1e-6})
    qc = {"n_epochs": len(epochs), "n_epochs_total": n_all, "n_bad_channels": len(bads),
          "kept_fraction": len(epochs) / max(n_all, 1), "duration_s": raw.times[-1]}
    if len(epochs) == 0:
        return Spectrum(np.array([]), np.empty((0, 0)), raw.ch_names, qc)
    psd = epochs.compute_psd(method="welch", fmin=fmin, fmax=fmax, n_fft=int(raw.info["sfreq"] * epoch_s))
    data, freqs = psd.get_data(return_freqs=True)
    return Spectrum(freqs, data.mean(axis=0), list(psd.ch_names), qc)


def combine(spectra: list[Spectrum]) -> Spectrum:
    """Epoch-weighted mean spectrum across runs of the same condition."""
    ok = [s for s in spectra if s.psd.size and s.qc["n_epochs"] > 0]
    if not ok:
        return Spectrum(np.array([]), np.empty((0, 0)), [], {"n_epochs": 0, "n_runs": 0})
    names = [c for c in ok[0].ch_names if all(c in s.ch_names for s in ok)]
    w = np.array([s.qc["n_epochs"] for s in ok], float)
    stack = np.stack([s.psd[[s.ch_names.index(c) for c in names]] for s in ok])
    psd = np.tensordot(w / w.sum(), stack, axes=1)
    qc = {"n_epochs": int(w.sum()), "n_runs": len(ok),
          "n_bad_channels_mean": float(np.mean([s.qc["n_bad_channels"] for s in ok])),
          "kept_fraction": float(w.sum() / sum(s.qc["n_epochs_total"] for s in ok))}
    return Spectrum(ok[0].freqs, psd, names, qc)
