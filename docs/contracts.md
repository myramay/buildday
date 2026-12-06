# Contracts — Constellate Forge build (v1)

Every workstream builds against this file. Only the lead changes it; if you need a change, say so in your final report.
Constants that are mirrored in code live in `forge-app/src/shared/constants.js` and `scoring-service/app/contracts.py`.

---

## 1. System overview

```
JSM "Evaluation referral" ──(avi:jira:created:issue trigger, Forge fn)──▶ Case issue + 4 child items (Jira project CNST)
                                                                                   │
Clinician assigns "Score: Complex Figure" to Constellate Scoring Agent (rovo:agentConnector)
                                                                                   ▼
Jira ──A2A 1.0 JSON-RPC (FIT-signed)──▶ scoring-service /a2a/json-rpc  (Python FastAPI, public HTTPS)
          SendMessage → TASK_STATE_WORKING (fast) ; async pipeline:
            GET attachment → /score (in-process) → upload annotated PNG → set issue property
            → comment (ADF) → transition "Needs Clinician Review" → TASK_STATE_COMPLETED
                                                                                   ▼
Issue panel (Forge UI Kit) reads issue property, renders annotated image + per-element table
Clinician Accept / Adjust / Reject per element → review record (Forge KVS) → transition "Scored"
Global page "Agreement dashboard" aggregates review records
rovo:agent "Intake Coordinator" + reusable actions; "Generate pre-assessment brief" → Confluence page + remote link
```

---

## 2. Scoring service HTTP API (`scoring-service/`)

Base URL: `SCORING_BASE_URL` (public HTTPS). All JSON. Service version: `GET /healthz`.

### Auth
- `/score` and `/rubric` need the header `X-Constellate-Secret: <SCORING_SHARED_SECRET>`. A missing or wrong secret gets a 401 response.
- `/a2a/json-rpc` and `/forge/*` are called by Atlassian. They are authenticated by the **Forge Invocation Token** (`Authorization: Bearer <FIT>`), verified against Atlassian's JWKS, and the FIT `aud` must equal our app id. They do not take the shared secret.
- `/healthz` is public.

### `GET /healthz` → `200 {"status":"ok","service":"constellate-scoring","version":"<semver>","rubric_version":"ccf-1.0"}`

### `GET /rubric` → the contents of `rubric.json`

### `POST /score`
Request: either `multipart/form-data` with field `image` (PNG/JPEG), or JSON `{"image_base64": "<b64 PNG/JPEG>", "case_ref": "optional string"}`.

Response `200`:
```json
{
  "rubric_version": "ccf-1.0",
  "figure": "Constellate Complex Figure (Rey-Osterrieth-style, original design)",
  "per_element": [
    {
      "element_id": "E01",
      "name": "Base rectangle",
      "score": 2,              // one of 0, 0.5, 1, 2
      "max": 2,
      "confidence": 0.91,      // 0..1
      "bbox": [x, y, w, h],    // ints, pixel coords in the ORIGINAL uploaded image
      "note": "Present, accurate and correctly placed."  // short, plain English, our own words
    }
  ],
  "total_score": 31.5,         // sum of per_element.score, max 36
  "max_total": 36,
  "overall_confidence": 0.82,  // 0..1
  "flags": [                   // may be empty
    {"code": "LOW_CONTRAST", "severity": "warning", "message": "Faint drawing; scores may be less reliable."}
  ],
  "annotated_image": "<base64 PNG, no data: prefix>",
  "processing_ms": 412,
  "synthetic_notice": "Draft score for clinician review. Not a clinical determination."
}
```
Flag codes:
- `LOW_CONTRAST`, `ROTATED_PAGE`, `PARTIAL_FIGURE`, `NO_FIGURE_FOUND`, `LOW_RESOLUTION`: severity `warning`.
- `ELEMENT_LOW_CONFIDENCE`: severity `info`, with `element_ids: [...]`.

Errors are `4xx/5xx` with `{"error":{"code":"...","message":"..."}}`. Codes: `BAD_IMAGE`, `UNAUTHORIZED`, `INTERNAL`.

### Rubric (`scoring-service/rubric.json`, version `ccf-1.0`)
The figure, the element names and all wording are **our own**. It is a Rey-Osterrieth-*style* figure, not the Rey figure. There are 18 elements, `E01`…`E18`:

| id | name |
|---|---|
| E01 | Base rectangle |
| E02 | Diagonal cross |
| E03 | Horizontal midline |
| E04 | Vertical midline |
| E05 | Roof triangle |
| E06 | Right pennant |
| E07 | Dotted circle (upper left) |
| E08 | Small square (lower left) |
| E09 | Parallel ticks (upper right) |
| E10 | Wave line (lower right) |
| E11 | Star above roof |
| E12 | Left antenna |
| E13 | Center diamond |
| E14 | Base stand |
| E15 | Cross in small square |
| E16 | Crescent beside roof |
| E17 | Bottom edge ticks |
| E18 | Corner arrow |

Each element scores as follows:

| Score | Meaning |
|---|---|
| 2 | Present, accurate and correctly placed |
| 1 | Present but distorted **or** misplaced |
| 0.5 | Present, distorted **and** misplaced, still recognisable |
| 0 | Absent or unrecognisable |

The maximum total is 36.

---

## 3. Assignable Scoring Agent (`rovo:agentConnector`, remote = scoring-service)

### Module keys
| Module | Key |
|---|---|
| `rovo:agentConnector` | `constellate-scoring-agent` (name "Constellate Scoring Agent"), productContexts `[jira]`, A2A `"1.0"` |
| `endpoint` | `a2a-json-rpc` → remote `constellate-remote`, `route: {path: /a2a/json-rpc}`, appSystemToken and appUserToken enabled |
| `remotes` | `constellate-remote`, `baseUrl: ${REMOTE_BASE_URL}` (Forge environment variable) |
| `endpoint` | `score-action-endpoint` → `/forge/actions/score-work-item` (used by the `action` below) |

### A2A behaviour
1. **`SendMessage` with `invocationType` `ISSUE_ASSIGNMENT`, `ISSUE_COMMENT_MENTION` or `ISSUE_MANUAL_TRIGGER`.**
   - Reply within 5 s with a task in state `TASK_STATE_WORKING` and the text "Scoring CNST-12…".
   - Run the pipeline in the background.
2. **`GetTask`** returns the stored task. On completion it returns `TASK_STATE_COMPLETED` and a markdown summary: a per-element table plus the total.
3. **Failure** sets the task to `TASK_STATE_FAILED` **and** always posts a Jira comment explaining the failure. There are no silent failures.
4. **`CancelTask`**: mark the task canceled. The pipeline checks for this between steps.
5. **Other `invocationType`s, or chat messages with no work item:** reply `TASK_STATE_COMPLETED` with a short help message that explains how to use the agent.

### Pipeline (identical for A2A and the Rovo action)
1. **Find the drawing.** `GET /rest/api/3/issue/{key}?fields=attachment,summary,labels,parent,status,assignee`.
   - Pick the newest image attachment (`image/png` or `image/jpeg`) whose filename does **not** start with `constellate-annotated-`.
   - If there is none, post a comment saying so and set state `TASK_STATE_INPUT_REQUIRED`.
2. **Score.** Download it with `GET /rest/api/3/attachment/content/{id}`, then call `score_image(bytes)` in process.
3. **Upload the annotated image.** `POST /rest/api/3/issue/{key}/attachments` with filename `constellate-annotated-<runId>.png`.
4. **Store the draft.** `PUT /rest/api/3/issue/{key}/properties/constellate.draftScore`, using the **issue property schema** (§4).
5. **No custom fields.** The app ships no `jira:customField` module, so there is no field step. The draft total and overall confidence live only in the `constellate.draftScore` issue property (step 4). Comments never mention custom fields.
6. **Comment** with an ADF comment (§6).
7. **Transition** to the status named `Needs Clinician Review`. If that is unavailable, try the fallbacks `["In Review", "Review"]`.
   - If no transition is available, add the label `constellate-needs-review` and mention this in the comment.
8. **Label.** Always add the label `constellate-drafted`.

Writes use `x-forge-oauth-system` (the app actor). Reads use `x-forge-oauth-user` where it is present, otherwise the system token.
- **Jira API base:** `https://api.atlassian.com/ex/jira/{cloudId}`.
- **`cloudId`** comes from the FIT claim `app.apiBaseUrl` or `context.cloudId`.

### Rovo action that calls the same pipeline
- `action` key `score-work-item`: actionVerb `UPDATE`, endpoint `score-action-endpoint`, input `issueKey` (string, required).
- The handler prefers `payload.context.jira.issueKey`.
- It runs synchronously. If the work would exceed 50 s it returns "started" and continues.

---

## 4. Jira data model

### Project
| Item | Value |
|---|---|
| Key | `CNST` (configurable; stored in KVS `config:projectKey`) |
| Name | "Constellate Evaluations (Synthetic)" |
| Case | a standard issue (type `Task`), with label `constellate-case` |
| Child items | sub-tasks of the case (type `Subtask`) |

Each child item is identified by its **label**, never by its summary:

| Child item | Summary | Label |
|---|---|---|
| Parent rating scale | `Parent rating scale — {childRef}` | `constellate-parent-form` |
| Teacher rating scale | `Teacher rating scale — {childRef}` | `constellate-teacher-form` |
| Complex figure scoring | `Score: Complex Figure — {childRef}` | `constellate-score-cfig` |
| Report | `Report — {childRef}` | `constellate-report` |

All seeded or created issues also carry the label `synthetic`.

The child is referred to by a pseudonymous ref such as `SYN-0007`. **Never use real names.**

### Workflow statuses (looked up by name)
`To Do` → `In Progress` → **`Needs Clinician Review`** → **`Scored`** (score items) / `Done` (other items).
- The setup page tries to create the missing statuses. Otherwise it shows a checklist.
- Code must tolerate their absence: use the fallback lists below.

| Target | Fallback list |
|---|---|
| Needs review | `["Needs Clinician Review","In Review","Review"]` |
| Scored | `["Scored","Done"]` |

### Issue property `constellate.draftScore` (value is JSON; keep it under 32 KB, **no image bytes**)
```json
{
  "schema": 1,
  "runId": "run_20261205T221500Z_ab12",
  "source": "agent",               // "agent" | "seed"
  "invocationType": "ISSUE_ASSIGNMENT",
  "assignedAt": "ISO-8601",        // when the agent was assigned / invoked
  "draftedAt": "ISO-8601",
  "sourceAttachmentId": "10023",
  "annotatedAttachmentId": "10031",
  "score": { /* the /score response WITHOUT annotated_image */ },
  "warnings": ["Annotated image could not be attached (HTTP 413)."],
  "synthetic": true
}
```

### Issue property `constellate.case` (on the case issue)
```json
{ "schema": 1, "childRef": "SYN-0007", "ageYears": 9, "grade": "4", "referralReason": "...", "parentFormStatus": "received|missing", "teacherFormStatus": "received|missing", "parentRatings": {...}, "teacherRatings": {...}, "synthetic": true }
```
The rating data uses a configurable placeholder scale (`docs/rating-scales.md`). The demo uses only freely available scales, or our own generic Likert items.

---

## 5. Review records (Forge KVS, `@forge/kvs`)

| Key | Value |
|---|---|
| `review:{issueId}` | one record per score item; re-reviewing overwrites it and increments `revision` |
| `config:projectKey` | project key, e.g. `"CNST"` |
| `config:confluenceSpaceKey` | e.g. `"CNST"` |
| `config:setup` | `{completedAt, statusesCreated, warnings[]}` |

```json
{
  "schema": 1,
  "issueId": "10045", "issueKey": "CNST-12", "caseKey": "CNST-10",
  "runId": "run_...", "rubricVersion": "ccf-1.0", "source": "agent",   // "agent" | "seed"
  "assignedAt": "ISO", "draftedAt": "ISO", "reviewedAt": "ISO",
  "reviewerAccountId": "557058:...",
  "decision": "accepted_unchanged" | "accepted_with_adjustments" | "rejected",
  "elements": [
    { "element_id": "E01", "name": "Base rectangle", "agent_score": 2, "agent_confidence": 0.91,
      "final_score": 2, "action": "accept" | "adjust" | "reject", "comment": "optional" }
  ],
  "agentTotal": 31.5, "finalTotal": 30, "revision": 1, "synthetic": true
}
```

### Per-element actions
| Action | Meaning |
|---|---|
| `accept` | final score = agent score |
| `adjust` | the clinician sets the final score |
| `reject` | the agent's element score is unusable; the clinician enters the final score; counts as a disagreement |

### Draft-level decision
| Decision | When |
|---|---|
| `accepted_unchanged` | every element is accepted |
| `accepted_with_adjustments` | any element is adjusted or rejected |
| `rejected` | the "Reject draft" button was used: the whole draft is discarded, and the clinician scores manually or re-runs the agent. No final scores are required. |

After saving, the item transitions to `Scored` unless the decision is `rejected`. A comment is also posted: "Clinician review recorded: 16/18 elements accepted unchanged; final total 30/36."

### Dashboard metrics (computed only from records; optional filter `source`)
- items scored (count of records)
- % of elements accepted unchanged: overall, and per element
- mean absolute adjustment, `|final − agent|`, over the elements that were not part of a rejected draft
- mean of `finalTotal − agentTotal`
- average time from assignment to approval (`reviewedAt − assignedAt`)
- the hardest elements: lowest % accepted unchanged
- the draft-rejection rate
- seeded records (`source:"seed"`) are badged **"Synthetic seed"**, and a toggle excludes them
- decision counts (`decisionCounts`: accepted unchanged / with adjustments / rejected) and the elements clinicians adjust most (`adjustedMost`: highest share of `adjust` + `reject` first)

### Per-element history and "Check these first" (computed from the same records; **no new storage keys**)
Computed by `computeElementHistory` / `selectCheckFirst` in `forge-app/src/review/metrics.js` and served to the issue panel by `getElementHistory` (§7).
- History covers every valid record **except the current work item's own** (matched by `issueId` or `issueKey`), seed records included; rejected drafts are excluded, as for the other element-level stats.
- Shape: `{reviews, elements: {E01: {element_id, name, reviewed, adjusted, rejected, changed, changedRate}}}`, where `changed = adjusted + rejected` and `changedRate = changed / reviewed`.
- An element is flagged **Check first** when `reviewed ≥ 3 && changedRate ≥ 0.25`, **or** the agent's confidence is `< 0.7` (`CHECK_FIRST`). With no history, or `reviewed < 3`, only the confidence reason applies.
- Guidance only: it never changes scores, defaults or what `saveReview` stores.

---

## 6. Agent comment format (ADF)
- **First line, in a panel of type `note`:**
  - "🧪 Synthetic data — Draft score for clinician review. The clinician makes the final scoring decision."
- **Heading:**
  - "Constellate Scoring Agent — draft score 31.5 / 36 (overall confidence 82%)"
- **Table:**
  - Element, Score, Max, Confidence, Note
  - Rows with confidence below 0.6 are prefixed with ⚠️
- **Flags:** a bullet list.
- **Link to the annotated image attachment:** a text link to `{siteUrl}/rest/api/3/attachment/content/{id}`, or a reference to the attachment by name. Do not use an ADF `media` node.
- **Footer:**
  - "Open the Constellate Review panel on this work item to accept, adjust or reject each element."
  - "rubric ccf-1.0 · run {runId}"

Never write "diagnosis" or "diagnose".

---

## 7. Forge module keys (the lead merges `manifest-parts/*.yml`)

| Workstream | Modules |
|---|---|
| B (agent) | `rovo:agentConnector` `constellate-scoring-agent`; `endpoint` `a2a-json-rpc`, `score-action-endpoint`; `action` `score-work-item`; `remotes` `constellate-remote` |
| C (review) | `jira:issuePanel` `constellate-review-panel` (title "Constellate Review"); `jira:globalPage` `constellate-dashboard` (title "Constellate — Scoring Agreement"); functions `review-resolver` (panel: `getReviewState`, `saveReview`, `getElementHistory`; uses only `context.extension.issue.key`; writes, and the `getElementHistory` issue read, run as the user with no app fallback) and `dashboard-resolver` (dashboard: `getDashboard` only) |
| D (intake) | `trigger` `referral-created-trigger` (avi:jira:created:issue); function `referral-handler`; `rovo:agent` `intake-coordinator` (name "Intake Coordinator"); `action`s `check-case-completeness`, `flag-informant-conflicts`, `draft-teacher-reminder`, `summarize-case-status`, `generate-preassessment-brief`, `list-cases` (function `intake-list-cases`); case actions accept a child ref (`SYN-0002`) or a Jira key as `caseKey`; `rovo:skill` `constellate-case-intake` (Preview); `graph:connector` (optional) |
| E (setup/seed) | `jira:adminPage` `constellate-setup` (title "Constellate Setup", `useAsConfig: true`?) or a `jira:globalPage` subpage; function `setup-resolver` |

Function keys must be ≤ 23 chars.

### Scopes (union)
- Jira:
  - `read:jira-work`
  - `write:jira-work`
  - `read:jira-user`
  - `manage:jira-configuration`
  - `manage:jira-project`
- Remote auth:
  - `read:app-system-token`
  - `read:app-user-token`
- Forge storage:
  - `storage:app`
- Confluence:
  - `write:page:confluence`
  - `read:space:confluence`
  - `read:page:confluence`
- JSM:
  - `read:servicedesk-request`
- Egress:
  - `permissions.external.fetch.backend: [${REMOTE_BASE_URL}]`, or rely on `remotes`

---

## 8. Shared constants (`forge-app/src/shared/constants.js`)
- `PROJECT_KEY_DEFAULT = "CNST"`
- `LABELS`: `{case, parentForm, teacherForm, scoreCfig, report, synthetic, drafted, needsReview}`
- `PROPS`: `{draftScore:"constellate.draftScore", case:"constellate.case"}`
- `STATUS`: `{needsReview:[…], scored:[…]}`
- `RUBRIC_VERSION = "ccf-1.0"`
- `SCORE_VALUES = [0, 0.5, 1, 2]`
- `SYNTHETIC_BANNER`
