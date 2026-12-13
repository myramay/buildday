# Data sources: access and license register

Checked 2026-12-13 against the official pages. Re-check before any new use. "Commercial OK" means the license permits
commercial use; it is not legal advice. Share-alike (CC-BY-SA) may extend to redistributed derived data; get counsel
before distributing trained weights derived from it.

| Dataset | Modalities and labels | Access | License | Use in this repo |
|---|---|---|---|---|
| SFARI_EEG multi-paradigm (OpenNeuro ds006780) | 64-ch EEG (rest + 6 paradigms incl. AV reaction time); ASD / TD / sibling groups; SRS-2, CPT, FSIQ, MABC, ADOS (ASD only), medication. Single site. | Open S3, no login | CC0 | **Milestone 1A** |
| HBN-EEG R1–R11 (OpenNeuro ds005505–ds005516) | 128-ch EEG (rest, movies, 4 tasks with responses); CBCL-derived p-factor, attention, internalizing, externalizing. No diagnoses. | Open S3, no login | CC-BY-SA 4.0; all rows `commercial_use=Yes` | Milestone 1B |
| HBN full phenotype (LORIS) | Clinician consensus diagnoses, KSADS, 140+ instruments | DUA co-signed by an institutional official (not the PI) | DUA; commercial use only for Commercial_Use=Yes participants | Milestone 1C, after DUA approval |
| Nasrabadi ADHD/control EEG (IEEE DataPort) | 19-ch task EEG; ADHD vs control, ages 7–12 | Free IEEE login | CC BY 4.0 | Cross-dataset check for 1B |
| TDBRAIN (Brainclinics) | Resting EEG; ADHD, MDD, OCD and other indications; mostly adults | ORCID login + web DUA | CC BY 4.0; no redistribution or modification of raw files | Optional |
| MIPDB (CMI) | EEG + eye tracking + behavior | INDI download | CC BY-NC-SA | Benchmarking only |
| ADHD-200, ABIDE I/II | fMRI + T1 | NITRC/INDI registration | Non-commercial | Benchmarking only (fMRI, later) |
| ABCD, NKI-RS phenotype, HCP-D, PNC | Various, no EEG except NKI | Institutional signing official | DUA/DUC | Needs a sponsor |

## Citations required
- ds006780: cite the dataset DOI on OpenNeuro and the papers listed in its README (SFARI Award 874845).
- HBN-EEG: Shirazi et al., HBN-EEG (doi 10.1101/2024.10.03.615261) and Alexander et al. 2017, Healthy Brain Network.
