# REPO_MAP — seen_v0 (Constellate) + Codegeist Forge build

_Last updated 2026-12-05 by the Codegeist build session._

## What is already here (the existing product, "Seen")

A Next.js 16 (App Router) + TypeScript + Tailwind + Prisma/SQLite app. Children do touch-based cognitive tasks, and clinicians review the results. See `README.md` and `docs/SPEC.md`.

| Area | Path | Notes |
|---|---|---|
| Data model | `prisma/schema.prisma` | `Clinician`, `Patient` (pseudonymous code, `isSample`), `Protocol`/`ProtocolStep`, `Session`, `TaskResult`, `RawEventLog` (gzip raw events) |
| Seed data | `prisma/seed.ts`, `src/lib/sim/` | fictional SAMPLE patients; synthetic event generators |
| Task UIs | `src/lib/tasks/*.tsx` | Trail Making A/B, Go/No-Go, Flanker, Spatial Span, Block Builder |
| Metrics | `src/lib/metrics/` | pure, versioned metric computation + vitest tests |
| Norms | `src/lib/norms/` | placeholders only, plus fictional demo reference overlays |
| API | `src/app/api/{sessions,patients,protocols,clinicians}` | route handlers |
| Dashboard | `src/app/dashboard` | patient page, charts, replay, export |
| CV | `src/lib/blocks/tracker.ts` (uncommitted on main) | **in-browser OpenCV.js** colour/homography tracker for Block Builder paper tiles. This is the only computer-vision code in the repo. |

### Gaps relative to the Codegeist brief
- **No parent/teacher intake or questionnaire logic exists** in this repo. Intake for the Forge app is modelled fresh in Jira/JSM; nothing is ported.
- **No complex-figure scoring prototype exists.** The Block Builder tracker is browser JS, made for colored tiles. The scoring service in `scoring-service/` is therefore a new Python/OpenCV implementation. Its approach follows the tracker's: normalize the page, check each region against a template, then score.
- The `main` working tree has substantial **uncommitted** work (Block Builder, protocols, print pages). This branch does not commit or modify any of those files. The only shared-file edits are the `tsconfig.json` and `eslint.config.mjs` excludes, which keep the new projects out of the Next build and lint.

## New in branch `codegeist-forge`

| Path | What |
|---|---|
| `forge-app/` | Forge app (Jira + JSM + Confluence + Rovo). App id `ari:cloud:ecosystem::app/1884e717-0ad0-4744-b067-49d3ada0f142`, runtime nodejs24.x. Has its own `node_modules`, so the parent repo's React 19 can't leak into the bundle. |
| `forge-app/manifest-parts/*.yml` | per-workstream module fragments. Only the lead merges them into `manifest.yml`. |
| `forge-app/src/shared/` | shared constants and types (lead-owned) |
| `scoring-service/` | Python FastAPI service with two jobs: `POST /score` (CV draft scoring) and the A2A 1.0 JSON-RPC remote behind `rovo:agentConnector` (the assignable Scoring Agent) |
| `scripts/` | seed and utility scripts |
| `docs/contracts.md` | interfaces every workstream builds against |
| `docs/REQUIREMENTS_CHECKLIST.md` | hackathon requirement → file mapping |
| `FORGE_NOTES.md` | verified Forge module, schema and CLI notes with doc links |

## Commands
```bash
# existing app
npm test && npm run build
# forge (Node 24 — Forge does not support Node 26)
export PATH=~/.nvm/versions/node/v24.23.0/bin:$PATH   # or: nvm use 24
cd forge-app && forge lint && forge deploy -e development
# scoring service
cd scoring-service && uv run uvicorn app.main:app --reload
```
