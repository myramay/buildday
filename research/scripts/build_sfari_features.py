"""Milestone 1A, step 1: stream ds006780 one subject at a time and keep only features.

For each ASD/TD subject: download the eyes-open resting runs (~42 MB) and the reaction-time task events,
compute features, write data/derived/ds006780/<subject>.json, then delete the raw files.
Usage: python scripts/build_sfari_features.py [--limit N] [--workers 3]
"""
from __future__ import annotations

import argparse
import io
import json
import shutil
import sys
import traceback
from concurrent.futures import ProcessPoolExecutor, as_completed
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from constellate_research.datasets import openneuro, sfari_eeg  # noqa: E402
from constellate_research.features.behavior import reaction_time_features  # noqa: E402
from constellate_research.features.eeg import spectral_features  # noqa: E402
from constellate_research.ingest import eeg  # noqa: E402
from constellate_research.paths import DERIVED, RAW  # noqa: E402

OUT = DERIVED / sfari_eeg.DATASET


def one(subject: str) -> dict:
    out_file = OUT / f"{subject}.json"
    if out_file.exists():
        return json.loads(out_file.read_text())
    raw_root = RAW / sfari_eeg.DATASET / subject
    rec = {"subject": subject, "dataset": sfari_eeg.DATASET}
    try:
        keys = sfari_eeg.subject_keys(subject)
        rest = sfari_eeg.task_files(keys, "Restingstate", "_eeg.bdf")
        spectra = []
        for k in rest:
            path = openneuro.fetch(k, raw_root)
            try:
                spectra.append(eeg.spectrum(eeg.load_raw(path)))
            finally:
                path.unlink(missing_ok=True)
        spec = eeg.combine(spectra)
        rec.update({f"qc_rest_{k}": v for k, v in spec.qc.items()})
        if spec.psd.size:  # keep the cleaned spectrum (tiny) so features can be recomputed without raw data
            import numpy as np
            OUT.mkdir(parents=True, exist_ok=True)
            np.savez_compressed(OUT / f"{subject}_rest_psd.npz", freqs=spec.freqs, psd=spec.psd.astype("float32"),
                                ch_names=np.array(spec.ch_names))
        if spec.qc.get("n_epochs", 0) >= 30:  # at least 60 s of clean resting EEG
            rec.update(spectral_features(spec.freqs, spec.psd, spec.ch_names))
        ev = sfari_eeg.task_files(keys, "AVSRT", "_events.tsv")
        if ev:
            txt = openneuro._get(f"{openneuro.BUCKET}/{ev[0]}").decode("utf-8-sig")
            rec.update(reaction_time_features(pd.read_csv(io.StringIO(txt), sep="\t")))
        rec["status"] = "ok"
    except Exception as e:  # keep going; failures are reported
        rec["status"] = f"error: {type(e).__name__}: {e}"
        rec["trace"] = traceback.format_exc(limit=3)
    finally:
        shutil.rmtree(raw_root, ignore_errors=True)
    OUT.mkdir(parents=True, exist_ok=True)
    out_file.write_text(json.dumps(rec, default=float))
    return rec


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--workers", type=int, default=3)
    a = ap.parse_args()
    subs = sfari_eeg.labelled(sfari_eeg.participants())["subject"].tolist()
    if a.limit:
        subs = subs[: a.limit]
    done = 0
    with ProcessPoolExecutor(a.workers) as ex:
        futs = {ex.submit(one, s): s for s in subs}
        for f in as_completed(futs):
            done += 1
            r = f.result()
            print(f"[{done}/{len(subs)}] {r['subject']} {r['status']} epochs={r.get('qc_rest_n_epochs')} "
                  f"eeg_feats={sum(k.startswith('eeg_') for k in r)} beh_feats={sum(k.startswith('beh_') for k in r)}",
                  flush=True)


if __name__ == "__main__":
    main()
