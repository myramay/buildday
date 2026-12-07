# Constellate scoring service

FastAPI service behind the Constellate Forge app. It does two jobs:

1. **`POST /score`**: classical computer-vision draft scoring of a drawing of the
   **Constellate Complex Figure (CCF-1)**, an original Rey-Osterrieth-*style* figure with
   18 elements and our own rubric (`rubric.json`, version `ccf-1.0`). Owned by workstream A
   (`app/scoring/`).
2. **A2A remote** for the assignable Rovo "Constellate Scoring Agent" (`app/agent/`, owned by
   workstream B). The agent calls `score_image(bytes)` from `app/scoring/engine.py` in process.

Every result is a **draft score for clinician review**. The clinician makes the final
scoring decision. All drawings in this repo are synthetic.

Contract: `docs/contracts.md` §2 (request/response shapes, flags, error codes).

## Layout

| Path | What |
|---|---|
| `app/scoring/figure.py` | Canonical CCF-1 geometry (single source of truth, figure units) |
| `app/scoring/engine.py` | `score_image(image_bytes) -> dict`: the /score response body |
| `app/scoring/router.py` | `POST /score`, `GET /rubric`, shared-secret auth |
| `rubric.json` | Figure description, scoring scale and the 18 element criteria, in our own words |
| `synth/generate.py` | Synthetic child-like drawings with ground truth (`generate_drawing(seed, profile)`) |
| `synth/eval_set/` | 30 evaluation drawings + `ground_truth.json` |
| `synth/seed_set/` | 8 demo drawings + `manifest.json` (`SYN-0001`..`SYN-0008`) |
| `eval.py` | Agreement report against ground truth, writes `EVAL_RESULTS.md` |
| `tests/test_scoring.py` | Engine schema, sanity and router auth tests |

## How the engine works

No learned model and no ground truth: the engine only sees the image.

1. Decode (PNG/JPEG, alpha flattened onto white), resize to 600-1000 px, estimate the paper
   background with a morphological closing and binarise the ink relative to it.
2. Estimate page rotation from the dominant straight-line direction (Hough).
3. Register the canonical figure to the ink: initial guesses from ink extent and projection
   profiles, then a coarse-to-fine pattern search over rotation, x/y scale and translation that
   minimises a truncated chamfer distance (structural frame weighted most).
4. Warp the ink into a canonical canvas. Stroke direction is estimated per pixel (structure
   tensor), so a template point only counts as covered by ink running the same way.
5. Elements that clearly sit where they should are *anchored* and their ink is set aside. The
   rest are matched greedily: local search over translation and scale; the best explanation of
   unclaimed ink wins it, then the others are searched again.
6. Per element: coverage at a tight tolerance, per-part coverage (missing strokes), how much
   nearby ink lies tightly on the template (stretching, tilting, extra strokes), best-fit scale
   and displacement. These give **present / distorted / misplaced**, mapped to 2 / 1 / 0.5 / 0.
   Confidence comes from each measurement's distance to its decision threshold.
7. An annotated PNG shows each element's box coloured by score, with a legend and a
   "SYNTHETIC - draft for clinician review" banner.

Thresholds were tuned on a separate development set (`python -m synth.generate --out DIR
--seed-base 9000`), not on `synth/eval_set`. Results: see [`EVAL_RESULTS.md`](EVAL_RESULTS.md).

## Run locally

Use any Python 3.11 environment with `requirements.txt` installed (for example a virtualenv at
`scoring-service/.venv`, with `PY=.venv/bin/python` from inside `scoring-service/`).

```bash
cd scoring-service
export SCORING_SHARED_SECRET=dev-secret        # or ALLOW_INSECURE_LOCAL=1 for local-only testing
$PY -m uvicorn app.main:app --port 8080

curl -s localhost:8080/healthz
curl -s -H "X-Constellate-Secret: dev-secret" localhost:8080/rubric | head
curl -s -H "X-Constellate-Secret: dev-secret" -F image=@synth/seed_set/SYN-0001.png \
  localhost:8080/score | python -m json.tool | head -40
```

JSON body is also accepted: `{"image_base64": "<b64>", "case_ref": "CNST-12"}`.

Auth: `/score` and `/rubric` need `X-Constellate-Secret`. A wrong or missing secret gets 401
`UNAUTHORIZED`. If `SCORING_SHARED_SECRET` is not set at all the service answers 503 (code
`INTERNAL`, "not configured"), unless `ALLOW_INSECURE_LOCAL=1` is set. Never set that in
production.

## Test and evaluate

```bash
cd scoring-service
$PY -m pytest -q                  # engine schema/sanity + router auth
$PY eval.py                       # scores synth/eval_set, rewrites EVAL_RESULTS.md
$PY eval.py --set DIR --no-write --errors   # any generated set, list every disagreement
$PY -m synth.generate             # regenerate synth/eval_set and synth/seed_set (deterministic)
```

Scoring takes roughly 1-2 s per drawing on one CPU core.

## Deploy (public HTTPS endpoint)

The Forge remote (`REMOTE_BASE_URL`) and the Rovo action need a public HTTPS base URL. The A2A
synchronous call times out at **55 s**, so cold starts must stay well under 30 s and one
scoring run (about 2 s) must not be queued behind a cold boot.

| Host | Cold start / idle behaviour | Notes |
|---|---|---|
| **Fly.io** | Machines can stay running (`min_machines_running = 1`, `auto_stop_machines = false`); no cold start | Builds the Dockerfile remotely, HTTPS on `*.fly.dev`, about $2-5/month for a shared-cpu-1x 1 GB machine |
| Render | Free tier sleeps after 15 min idle; wake-up often 30-60 s | Paid Starter instance is always on and fine; free tier is too slow for the 55 s budget |
| Railway | Always-on by default (no sleep unless enabled) | Simple Dockerfile deploys; usage-based billing |
| Google Cloud Run | Scales to zero; cold start of this image (OpenCV + numpy) is typically 5-15 s | Set `--min-instances=1` to avoid it (billed while idle); the in-process A2A task store also wants exactly one instance |

**Recommendation: Fly.io with one always-on machine.** It is the simplest option with no cold
starts, it builds straight from this Dockerfile, and a single machine suits the in-process A2A
task store that workstream B keeps in memory or `DATA_DIR`.

```bash
cd scoring-service
fly launch --no-deploy --name constellate-scoring --internal-port 8080   # creates fly.toml
# in fly.toml: [http_service] auto_stop_machines = "off", min_machines_running = 1
fly secrets set SCORING_SHARED_SECRET=<random 32+ chars>
fly deploy                       # remote builder; nothing is built on this laptop
curl https://constellate-scoring.fly.dev/healthz
```

Then set the Forge environment variable `REMOTE_BASE_URL` to `https://constellate-scoring.fly.dev`.
Railway, or Render on a paid instance, are fine fallbacks with the same Dockerfile.

The container runs as a non-root user, listens on `$PORT` (default 8080) and has a
`HEALTHCHECK` on `/healthz`. Do not build the image on the founder's laptop (disk is nearly
full); use the host's remote builder.
