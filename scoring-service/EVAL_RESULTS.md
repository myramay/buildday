# CCF-1 scoring engine: evaluation on synthetic drawings

## Rules vs learned layer

The engine measures each element, then scores it with fixed rules. The **learned layer** (`app/scoring/learned.py`) is a small softmax model on those same measurements, pre-trained on 600 *other* synthetic drawings (seeds 40000+); it never saw this set. In Jira it is retrained from clinician reviews (see `docs/learning.md`).

| Metric | Rules only | Rules + learned layer |
|---|---|---|
| Per-element exact agreement | 82.8% | **85.6%** |
| Within one step | 95.7% | 97.0% |
| Total score MAE (of 36) | 0.95 | 0.98 |
| Pearson r, total scores | 0.981 | 0.983 |
| Mean confidence when right / wrong | 0.82 / 0.60 | 0.87 / 0.66 |

| Element | Rules exact | Learned exact |
|---|---|---|
| E01 Base rectangle | 100% | 100% |
| E02 Diagonal cross | 97% | 100% |
| E03 Horizontal midline | 87% | 93% |
| E04 Vertical midline | 80% | 97% |
| E05 Roof triangle | 97% | 93% |
| E06 Right pennant | 90% | 90% |
| E07 Dotted circle (upper left) | 83% | 87% |
| E08 Small square (lower left) | 67% | 70% |
| E09 Parallel ticks (upper right) | 77% | 80% |
| E10 Wave line (lower right) | 87% | 87% |
| E11 Star above roof | 83% | 83% |
| E12 Left antenna | 87% | 87% |
| E13 Center diamond | 77% | 80% |
| E14 Base stand | 87% | 90% |
| E15 Cross in small square | 57% | 60% |
| E16 Crescent beside roof | 80% | 83% |
| E17 Bottom edge ticks | 77% | 77% |
| E18 Corner arrow | 80% | 83% |

The sections below describe the deployed configuration (rules + learned layer).

> **Synthetic data only.** These numbers compare the CV engine with the labels of *generated* drawings (`synth/generate.py`), whose distortions were designed by the same team that wrote the engine. They show the pipeline works end to end and is internally consistent. They are **not** evidence of agreement with clinicians on real children's drawings, and the engine is not clinically validated. Every output is a draft score for clinician review.

Set: `synth/eval_set`: 30 drawings, 540 element ratings. Reproduce with `python eval.py`.

Decision thresholds and the confidence reliability table (`RELIABILITY` in `app/scoring/engine.py`) were tuned on a separate development set (80 drawings, seeds 9000+, not committed), not on this evaluation set.

## Headline

| Metric | Value |
|---|---|
| Per-element exact agreement | **85.6%** |
| Per-element within one step (0 / 0.5 / 1 / 2) | 97.0% |
| Total score MAE (of 36) | 0.98 |
| Total score mean bias (engine minus truth) | +0.22 |
| Pearson r, total scores | 0.983 |
| Mean confidence when engine agrees | 0.87 |
| Mean confidence when engine disagrees | 0.66 |
| Mean processing time per drawing | 4498 ms |

## Per element

| Element | Name | Exact | Within one step |
|---|---|---|---|
| E01 | Base rectangle | 100% | 100% |
| E02 | Diagonal cross | 100% | 100% |
| E03 | Horizontal midline | 93% | 100% |
| E04 | Vertical midline | 97% | 100% |
| E05 | Roof triangle | 93% | 100% |
| E06 | Right pennant | 90% | 97% |
| E07 | Dotted circle (upper left) | 87% | 100% |
| E08 | Small square (lower left) | 70% | 100% |
| E09 | Parallel ticks (upper right) | 80% | 100% |
| E10 | Wave line (lower right) | 87% | 93% |
| E11 | Star above roof | 83% | 97% |
| E12 | Left antenna | 87% | 100% |
| E13 | Center diamond | 80% | 93% |
| E14 | Base stand | 90% | 97% |
| E15 | Cross in small square | 60% | 80% |
| E16 | Crescent beside roof | 83% | 100% |
| E17 | Bottom edge ticks | 77% | 93% |
| E18 | Corner arrow | 83% | 97% |

## Confusion matrix (rows = ground truth, columns = engine)

| truth \ engine | 0 | 0.5 | 1 | 2 |
|---|---|---|---|---|
| **0** | 46 | 13 | 5 | 0 |
| **0.5** | 3 | 27 | 12 | 1 |
| **1** | 9 | 12 | 115 | 14 |
| **2** | 1 | 0 | 8 | 274 |

## By profile (total score MAE)

| Profile | Drawings | MAE |
|---|---|---|
| complete | 6 | 0.75 |
| typical | 8 | 1.06 |
| sparse | 5 | 1.30 |
| distorted | 6 | 1.08 |
| faint | 5 | 0.70 |

## Flags raised

`ELEMENT_LOW_CONFIDENCE` x23, `LOW_CONTRAST` x5, `PARTIAL_FIGURE` x2, `ROTATED_PAGE` x17

## Caveats

- The generator and the engine share the canonical CCF-1 geometry, and the generator's distortion types (bends, missing parts, stretching, rotation, displacement) are ones we chose. Real drawings show failure modes we have not modelled (perseveration, overdrawing, erasures, fragmented strokes, paper photographed at an angle).
- The hardest calls are between 1 and 0.5 (distorted *and* misplaced), and small elements close to other strokes.
- Next step before any clinical use: collect consented, de-identified drawings scored by two clinicians and measure agreement against them.
