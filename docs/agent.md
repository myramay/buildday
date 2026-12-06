# Constellate Scoring Agent (workstream B)

The Constellate Scoring Agent is an assignable Jira agent. A clinician assigns a
"Score: Complex Figure" work item to it, and it posts a **draft score for clinician review**.
The clinician always makes the final scoring decision. All data is synthetic.

## Architecture

```
Jira ──A2A 1.0 JSON-RPC (FIT-signed, x-forge-oauth-system/user)──▶ POST /a2a/json-rpc
Rovo ──action score-work-item (Forge Remote endpoint)────────────▶ POST /forge/actions/score-work-item
                                                │
                       scoring-service/app/agent (FastAPI router)
   fit.py        verify the Forge Invocation Token (JWKS, RS256, aud, iss, exp)
   service.py    JSON-RPC dispatch, background runs, Rovo action (sync up to the time limit, then "started")
   pipeline.py   contracts §3 steps 1–8 (shared by both entry points)
   jira_client.py  Jira REST v3 (httpx)
   formatting.py ADF comment (§6) and the markdown task summary
   task_store.py SQLite in $DATA_DIR/agent_tasks.db (GetTask survives restarts)
   scorer.py     in-process app.scoring.engine.score_image (workstream A); mock_scorer.py is for tests only
```

Manifest modules are in `forge-app/manifest-parts/agent.yml`. The icon is at
`forge-app/resources/agent/icons/constellate-scoring-agent.svg`.

## Protocol (mirrors atlassian-labs/explore-forge-remote-agent)

- **Transport.** JSON-RPC 2.0 over `POST /a2a/json-rpc`. Streaming is off (`streaming: false`), so Jira polls with `GetTask`.
- **Methods.** `SendMessage`, `GetTask` and `CancelTask`. The A2A 0.3 aliases `message/send`, `tasks/get` and `tasks/cancel` are accepted too. `SendStreamingMessage` and `SubscribeToTask` return `-32004`.
- **Errors.**
  - `-32001` TaskNotFound
  - `-32002` TaskNotCancelable
  - `-32601` unknown method
  - `-32602` missing `params.message`
  - `-32700` invalid JSON (HTTP 400)
  - An invalid FIT returns HTTP 401.
- **Request.** `params.message.parts` contains `[{text}, {data}]`. The data part carries:
  - `userAccountId` and `agentAccountId`
  - `invocationType`
  - `issue.id`
  - `issue.fields.{key,summary,description}`
  - `comment`

  Attachments are not sent, so the agent fetches them over REST.
- **Response.** `SendMessage` returns `result.task`. `GetTask` and `CancelTask` return the task itself as `result`. A task looks like this:
  ```json
  {"id","contextId","status":{"state":"TASK_STATE_WORKING","message":{"role":"ROLE_AGENT",
   "parts":[{"text":"Scoring CNST-12…","mediaType":"text/markdown","metadata":{}}],
   "messageId","taskId","contextId","metadata":{},"extensions":[],"referenceTaskIds":[]},
   "timestamp":"…Z"},"artifacts":[],"history":[],"metadata":{}}
  ```

### Behaviour

| Trigger | Response |
|---|---|
| `ISSUE_ASSIGNMENT`, `ISSUE_COMMENT_MENTION`, `ISSUE_MANUAL_TRIGGER` or `ISSUE_WORKFLOW_ASSIGNMENT`, with a work item | `TASK_STATE_WORKING` "Scoring CNST-12…" in about 50 ms. The pipeline then runs in the background. |
| Chat text "score CNST-12" (no invocationType) | The same as a manual trigger. |
| Anything else | `TASK_STATE_COMPLETED` with the help text. |
| Pipeline finished | `GetTask` returns `TASK_STATE_COMPLETED` with a markdown summary: banner, per-element table, total, flags and where the item moved. |
| No PNG or JPEG drawing | A Jira comment saying the drawing is needed, and `TASK_STATE_INPUT_REQUIRED`. When the user replies on the same task, the pipeline runs again. |
| Scorer, Jira or other error | `TASK_STATE_FAILED` and an explanatory Jira comment. |
| No forwarded OAuth token | `TASK_STATE_AUTH_REQUIRED`. |
| `CancelTask` | `TASK_STATE_CANCELED`. The pipeline checks for this between steps and makes no further writes. |
| Service restart while a task is `WORKING` | The task becomes `FAILED` with "re-assign to retry", because tokens are only held in memory. |

## Pipeline

The pipeline follows contracts §3. Jira writes use `x-forge-oauth-system`, and Jira reads use `x-forge-oauth-user`.

1. **Find the drawing.** Call `GET /rest/api/3/issue/{key}?fields=attachment,summary,labels,parent,status,assignee`. Take the newest `image/png` or `image/jpeg` attachment whose name does not start with `constellate-annotated-`.
2. **Score it.** Download it with `GET /rest/api/3/attachment/content/{id}?redirect=false` (20 MB cap). Call `score_image(bytes)` in a worker thread.
3. **Attach the annotated image.** `POST /rest/api/3/issue/{key}/attachments` (`X-Atlassian-Token: no-check`), named `constellate-annotated-<runId>.png`. This step is best effort: a failure is recorded in `warnings`.
4. **Set the custom fields.** `GET /rest/api/3/field`, then `PUT /rest/api/3/app/field/{id}/value` for "Constellate Draft Score" and "Constellate Agent Confidence". This step is best effort.
   - The draft score is the total.
   - The confidence is a **percentage, 0–100**.
5. **Save the draft.** `PUT /rest/api/3/issue/{key}/properties/constellate.draftScore`, in the §4 schema with no image bytes. This step is required.
6. **Move the work item.** Transition to `Needs Clinician Review`, then try `In Review` and then `Review`. The status is matched by target status name, then by transition name. If no transition matches, the `constellate-needs-review` label is added.
7. **Post the comment.** An ADF comment (§6):
   - a note panel with the synthetic banner
   - a heading
   - a table, with ⚠️ on rows below 0.6 confidence
   - the flags
   - a link to the annotated image at `{siteUrl}/rest/api/3/attachment/content/{id}`
   - the transition note
   - the footer
8. **Label the work item.** Always add the `constellate-drafted` label.

The transition runs before the comment so that the comment can say what happened. Contract steps 6 and 7 are otherwise unchanged.

## Rovo action `score-work-item`

`POST /forge/actions/score-work-item` is FIT-verified.

**Finding the issue key.** The handler checks these places in order:
1. `payload.context.jira.issueKey`
2. `context.jira.issueKey`
3. `payload.issueKey`
4. `issueKey`
5. `inputs.issueKey`

**Running.** The handler runs the same pipeline.
- If it finishes within `ACTION_SYNC_BUDGET_S` (default 45 s), the response is JSON: `{status, issueKey, message (markdown), runId, totalScore, maxTotal, overallConfidence, flags, synthetic}`.
- Otherwise it returns `{status:"started", …}` and the run continues in the background.

## Security

- **FIT verification** (`fit.py`), as in `@forge-ahead/remote`:
  - Only `Authorization: Bearer` is accepted, with `alg` RS256 and a `kid`.
  - Keys come from `https://forge.cdn.prod.atlassian-dev.net/.well-known/jwks.json`. They are cached for 1 h, and the JWKS is re-fetched when an unknown `kid` arrives (at most every 30 s).
  - The token must have `aud` equal to `FORGE_APP_ID` (in ARI form; a bare UUID is normalised), `iss` equal to `forge/invocation-token`, and a valid `exp` (10 s leeway).
- **Jira base URL.** The Jira base comes from the FIT claim `app.apiBaseUrl`. If that is missing, the agent uses `https://api.atlassian.com/ex/jira/{context.cloudId}`.
- **Tokens.**
  - OAuth tokens live only on the `JiraClient` for one run, and are dropped when it closes.
  - They are never logged and never written to SQLite.
  - Log lines contain only task ids, issue keys, states and HTTP status codes.
- **Local testing only.** `SKIP_FIT_VERIFICATION=1` decodes the token without checking it. `JIRA_API_BASE_URL` overrides the Jira base. Never set either in a public deployment.

## Configuration

| Env var | Purpose |
|---|---|
| `FORGE_APP_ID` | The app ARI that FIT `aud` must match. The default is in `app/config.py`. |
| `DATA_DIR` | Directory for the SQLite task store. The default is `/tmp/constellate-data`; use a persistent disk in production. |
| `ACTION_SYNC_BUDGET_S` | How long the Rovo action waits synchronously (default 45). |
| `FORGE_JWKS_URL` | Override the JWKS URL (tests or Isolated Cloud). |
| `SKIP_FIT_VERIFICATION=1` | Local tests only. |
| `MOCK_SCORER=1` | Local tests only. Uses `mock_scorer`, which does not look at the drawing. |
| `JIRA_API_BASE_URL` | Local simulation only. Points Jira calls at a fake Jira. |

On the Forge side, `REMOTE_BASE_URL` is read from the deploying shell's environment:

```sh
export REMOTE_BASE_URL=https://… && forge deploy
```

It is **not** set with `forge variables set`.

Scopes: `read:jira-work`, `write:jira-work`, `read:app-system-token`, `read:app-user-token`.

## Testing locally

Use the Python environment at `scoring-service/.venv`, or any environment that has the packages in `requirements.txt`.

**Unit and integration tests.** These use a mock Jira (`httpx.MockTransport`) and an RSA-signed FIT from a local JWKS:

```sh
cd scoring-service
.venv/bin/python -m pytest tests/test_agent.py tests/test_agent_fit.py -q
```

**End-to-end over HTTP with a built-in fake Jira**, with no Atlassian site:

```sh
# terminal 1
SKIP_FIT_VERIFICATION=1 MOCK_SCORER=1 JIRA_API_BASE_URL=http://127.0.0.1:8765 \
  DATA_DIR=/tmp/constellate-sim .venv/bin/uvicorn app.main:app --port 8000
# terminal 2
.venv/bin/python tools/a2a_simulate.py --fake-jira 8765 [--image drawing.png] [--cancel-after 0.5]
```

Leave out `MOCK_SCORER=1` once `app.scoring.engine` exists, so that the real engine scores `--image`.

**Real Jira through Forge:**

1. Start the service with the real `FORGE_APP_ID` and without the `SKIP_`/`MOCK_` variables.
2. Run `scripts/dev-tunnel.sh 8000`, then follow the printed `export REMOTE_BASE_URL=… && forge deploy … && forge install --upgrade …` commands. Only the lead deploys.
3. In Jira, assign a "Score: Complex Figure" work item that has a drawing to **Constellate Scoring Agent**.

Non-production environments fail for users who are not app contributors (FORGE_NOTES §3). Use production for judges.
