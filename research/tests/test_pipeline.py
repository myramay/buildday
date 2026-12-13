import numpy as np
import pandas as pd
import pytest

from constellate_research.datasets import sfari_eeg
from constellate_research.features.behavior import reaction_time_features
from constellate_research.features.eeg import region_of, spectral_features
from constellate_research.features.registry import describe, modality
from constellate_research.modeling import evaluate as ev


def synth_spectrum(exponent=1.5, alpha=10.0):
    f = np.arange(1, 45.25, 0.5)
    p = (10 ** (1.0 - exponent * np.log10(f)) + 0.6 * np.exp(-((f - alpha) ** 2) / 2.0)) * 1e-12
    return f, np.tile(p, (6, 1)), ["Fz", "Cz", "T7", "Pz", "Oz", "AF3"]


def test_spectral_features_recover_known_parameters():
    f, p, ch = synth_spectrum(exponent=1.7, alpha=9.5)
    out = spectral_features(f, p, ch)
    assert out["eeg_global_aperiodic_exponent"] == pytest.approx(1.7, abs=0.1)
    assert out["eeg_global_alpha_peak_freq"] == pytest.approx(9.5, abs=0.4)
    rel = [out[f"eeg_global_rel_{b}"] for b in ("delta", "theta", "alpha", "beta", "gamma")]
    assert sum(rel) == pytest.approx(1.0, abs=1e-6)


def test_regions():
    assert [region_of(c) for c in ["Fp1", "FC3", "C4", "T8", "TP7", "CP1", "P3", "PO7", "O1", "Iz", "FT7"]] == [
        "frontal", "central", "central", "temporal", "parietal", "parietal", "parietal", "occipital", "occipital", "occipital", "temporal"]


def test_reaction_time_features():
    rows = []
    t = 1.0
    for i in range(60):
        tt = ["Auditory_stim", "Visual_stim", "Audiovisual_stim"][i % 3]
        rt = {"Auditory_stim": 0.40, "Visual_stim": 0.35, "Audiovisual_stim": 0.30}[tt]
        rows.append((t, tt))
        if i % 20 != 0:  # 3 misses
            rows.append((t + rt, "Response_button"))
        t += 2.0
    out = reaction_time_features(pd.DataFrame(rows, columns=["onset", "trial_type"]))
    assert out["beh_miss_rate"] == pytest.approx(3 / 60)
    assert out["beh_rt_av_ms"] == pytest.approx(300, abs=1)
    assert out["beh_multisensory_gain_ms"] == pytest.approx(50, abs=1)


def test_label_leaking_columns_are_rejected():
    with pytest.raises(ValueError):
        sfari_eeg.check_no_leak(["q_srs2_total_t", "ados_css"])
    sfari_eeg.check_no_leak(["q_srs2_total_t", "eeg_global_rel_alpha"])


def test_disjoint_guard():
    with pytest.raises(AssertionError):
        ev.assert_disjoint(["a", "b"], ["b", "c"])


def test_cross_validation_never_shares_subjects_and_finds_signal():
    rng = np.random.default_rng(0)
    n = 120
    y = rng.integers(0, 2, n)
    X = pd.DataFrame({"signal": y + rng.normal(0, 0.8, n), "noise": rng.normal(0, 1, n)})
    groups = np.array([f"s{i}" for i in range(n)])
    r = ev.cross_validate(X, y, groups, "t", n_repeats=2)
    assert np.isfinite(r.oof).all()
    perf, _ = ev.bootstrap(y, {"t": r.oof}, [], n_boot=200)
    assert perf.loc[0, "auroc"] > 0.7
    assert r.contributions.shape == (n, 2)


def test_repeated_rows_of_one_subject_stay_together():
    rng = np.random.default_rng(1)
    subjects = np.repeat(np.arange(40), 3)  # 3 recordings per subject
    y = np.repeat(rng.integers(0, 2, 40), 3)
    X = pd.DataFrame({"x": rng.normal(size=120)})
    from sklearn.model_selection import StratifiedGroupKFold
    for tr, te in StratifiedGroupKFold(5, shuffle=True, random_state=0).split(X, y, subjects):
        ev.assert_disjoint(subjects[tr], subjects[te])


def test_leave_one_site_out_and_site_predictability():
    rng = np.random.default_rng(2)
    n = 150
    sites = np.repeat(["A", "B", "C"], 50)
    y = rng.integers(0, 2, n)
    X = pd.DataFrame({"signal": y + rng.normal(0, 0.7, n), "site_shift": (sites == "B") * 3.0 + rng.normal(0, 1, n)})
    loso = ev.leave_one_site_out(X, y, sites, "m")
    assert set(loso["held_out_site"]) == {"A", "B", "C"}
    assert ev.site_predictability(X, sites) > 0.5
    assert ev.site_predictability(X, np.repeat("A", n)) is None


def test_every_feature_family_has_a_description():
    for f in ["eeg_frontal_rel_theta", "eeg_global_aperiodic_exponent", "beh_rt_cv", "q_srs2_total_t", "demo_age"]:
        assert describe(f) != f
    assert modality("eeg_global_rel_alpha") == "EEG" and modality("q_srs2_total_t") == "Questionnaire"


def test_no_diagnostic_language_in_report_text():
    from constellate_research.report.html import DISCLAIMER
    assert "not a diagnosis" in DISCLAIMER and "Research use only" in DISCLAIMER
