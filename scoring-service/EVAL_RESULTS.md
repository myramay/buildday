# CCF-1 scoring engine: evaluation on synthetic drawings

> **Synthetic data only.** These numbers compare the CV engine with the labels of *generated* drawings (`synth/generate.py`), whose distortions were designed by the same team that wrote the engine. They show the pipeline works end to end and is internally consistent. They are **not** evidence of agreement with clinicians on real children's drawings, and the engine is not clinically validated. Every output is a draft score for clinician review.

Set: `synth/eval_set`: 30 drawings, 540 element ratings. Reproduce with `python eval.py`.

Decision thresholds and the confidence reliability table (`RELIABILITY` in `app/scoring/engine.py`) were tuned on a separate development set (80 drawings, seeds 9000+, not committed), not on this evaluation set.

## Headline

| Metric | Value |
|---|---|
| Per-element exact agreement | **81.9%** |
| Per-element within one step (0 / 0.5 / 1 / 2) | 95.2% |
| Total score MAE (of 36) | 1.02 |
| Total score mean bias (engine minus truth) | -0.18 |
| Pearson r, total scores | 0.980 |
| Mean confidence when engine agrees | 0.83 |
| Mean confidence when engine disagrees | 0.61 |
| Mean processing time per drawing | 1099 ms |

## Per element

| Element | Name | Exact | Within one step |
|---|---|---|---|
| E01 | Base rectangle | 100% | 100% |
| E02 | Diagonal cross | 97% | 97% |
| E03 | Horizontal midline | 87% | 97% |
| E04 | Vertical midline | 80% | 100% |
| E05 | Roof triangle | 97% | 100% |
| E06 | Right pennant | 87% | 97% |
| E07 | Dotted circle (upper left) | 83% | 100% |
| E08 | Small square (lower left) | 67% | 87% |
| E09 | Parallel ticks (upper right) | 77% | 100% |
| E10 | Wave line (lower right) | 87% | 97% |
| E11 | Star above roof | 83% | 100% |
| E12 | Left antenna | 80% | 100% |
| E13 | Center diamond | 73% | 90% |
| E14 | Base stand | 80% | 90% |
| E15 | Cross in small square | 57% | 73% |
| E16 | Crescent beside roof | 80% | 100% |
| E17 | Bottom edge ticks | 80% | 90% |
| E18 | Corner arrow | 80% | 97% |

## Confusion matrix (rows = ground truth, columns = engine)

| truth \ engine | 0 | 0.5 | 1 | 2 |
|---|---|---|---|---|
| **0** | 47 | 13 | 4 | 0 |
| **0.5** | 5 | 28 | 9 | 1 |
| **1** | 16 | 23 | 92 | 19 |
| **2** | 1 | 4 | 3 | 275 |

## By profile (total score MAE)

| Profile | Drawings | MAE |
|---|---|---|
| complete | 6 | 0.58 |
| typical | 8 | 1.56 |
| sparse | 5 | 0.70 |
| distorted | 6 | 1.25 |
| faint | 5 | 0.70 |

## Flags raised

`ELEMENT_LOW_CONFIDENCE` x24, `LOW_CONTRAST` x5, `PARTIAL_FIGURE` x2, `ROTATED_PAGE` x17

## Caveats

- The generator and the engine share the canonical CCF-1 geometry, and the generator's distortion types (bends, missing parts, stretching, rotation, displacement) are ones we chose. Real drawings show failure modes we have not modelled (perseveration, overdrawing, erasures, fragmented strokes, paper photographed at an angle).
- The hardest calls are between 1 and 0.5 (distorted *and* misplaced), and small elements close to other strokes.
- Next step before any clinical use: collect consented, de-identified drawings scored by two clinicians and measure agreement against them.
