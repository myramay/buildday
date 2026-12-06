# Learning from clinicians, rotated/stretched details, recall trials, "Show on drawing"

Branch `codegeist-forge-learning` (Rachel). Everything uses synthetic data only; nothing needs a licence.

## What changed

| Feature | Where | What it does |
|---|---|---|
| **Learned scoring layer** | `scoring-service/app/scoring/learned.py`, `model_default.json` | A small softmax model on the engine's own per-element measurements. Pre-trained on 600 synthetic drawings (seeds 40000+, never the eval set). The engine still decides with its rules; the learned layer can overrule a rule score. Every element now also reports `rule_score`, `scored_by` and `measurements`; the response has `model` and `image_size`. All additive: old consumers are unaffected. |
| **Retraining from clinician reviews** | `learned.learn()`, `POST /forge/learning/train`, `POST /forge/learning/sync` (FIT auth) | Review records now keep each element's `measurements` + `rule_score`. After every saved review, Forge sends all reviewed elements to the service, which fine-tunes from the pre-trained weights (an L2 pull back to them, so a few reviews move it only a little) and checks it with grouped 5-fold cross-validation. The new model is switched on only if it beats both the rules and the current model on held-out reviews, and only from 5 reviewed drawings on. |
| **Per-site model** | `app/scoring/model_store.py`, `forge-app/src/review/learning.js` | One model per Jira site + Forge environment. Forge KVS (`learning:state`) is the source of truth; the service caches it in `DATA_DIR`. Because Fly's `/tmp` is wiped on redeploy, Forge re-sends the model whenever the dashboard's Learning tab opens (it compares model ids). Until then the agent falls back to the pre-trained model, never to something wrong. |
| **Learning tab** | dashboard (`src/dashboard/frontend/index.jsx`) | Active model, reviews it can learn from, held-out agreement (learned vs rules) per retrain as a line chart, retraining history, "Retrain now", and "Use rules only" / "Use learned layer". |
| **Panel: "the agent learned from this review"** | `saveReview` returns `learning`; shown under "Review saved" | |
| **Rescue pass for turned/squashed details** | `engine.py` `_rescue` | Elements the upright search can't place get a second search over rotated (±20/35/50°) and stretched (0.55x, 1.75x on 4 axes) templates. A match counts as present but distorted ("drawn turned or squashed"), never accurate, and needs ≥ 85% coverage (below that, rescued fits were mostly stray ink). |
| **Show on drawing (Jira panel)** | `src/review/highlight.js`, resolver `getElementView` | Each element row gets a "Show on drawing" toggle: a close-up and a locator (the rest of the drawing dimmed, the element boxed), rendered from the annotated PNG with `pngjs`, right inside the row. |
| **Recall trials** | `synth/generate.py` `generate_trials`, `RECALL_ITEMS`, `src/seed/recall.js`, setup step 6, panel "Recall profile" | Immediate and delayed recall of the same figure by the same synthetic child. New referrals get two more child items; the setup page can add them (with drawings) to the demo cases. The panel shows copy vs immediate vs delayed totals and retention. |

## Numbers (synthetic, `python eval.py`)

See `scoring-service/EVAL_RESULTS.md` for the current table (rules only vs rules + learned layer on `synth/eval_set`).
These compare against generator labels, not clinicians. Recall-drawing agreement (rules only, 40 drawings): 80.7%.

## To deploy (Myra)

1. **Scoring service (Fly):** `fly deploy` from `scoring-service/`. No new secrets or dependencies (numpy only). `model_default.json` ships in the image.
2. **Forge:** `forge deploy` + `forge install --upgrade`. The `constellate-remote` remote now declares `operations: [compute, storage]` (needed for `invokeRemote`), which is a major-version change, so the upgrade needs admin approval on each site. New dependency: `pngjs`.
3. Optional demo data: Setup page → step 6 "Add recall trials" (after step 5).

## Limits worth saying out loud

- The learned layer and the rescue pass are measured on synthetic drawings whose distortions we designed. Real children's drawings will differ.
- Retraining learns a clinic's *conventions* (how it scores what the engine measures); it cannot fix what the engine does not measure.
- The weakest elements are still the small square (E08) and its cross (E15): overlapping strokes and a template that is tiny relative to drawing jitter. Better measurement there, not more learning, is the next step.
