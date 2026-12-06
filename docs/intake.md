# Intake automation, Intake Coordinator agent, pre-assessment brief, Teamwork Graph

Workstream D. Code lives in `forge-app/src/intake/`, `forge-app/src/brief/` and `forge-app/src/graph/`. The manifest part is `forge-app/manifest-parts/intake.yml`. Tests are in `forge-app/test/intake-*.test.js`.

All data is **synthetic**. No text in this workstream offers a clinical determination. Scores are "draft scores for clinician review", and the clinician has the final say.

---

## 1. Referral → case

**Trigger:** `referral-created-trigger` fires on `avi:jira:created:issue` with `filter.ignoreSelf: true` and runs `referral-handler` (`referralHandler`). JSM has no "request created" event, so we listen for the Jira issue event.

### Recognising a referral
Any one of these signals is enough:
1. The issue is a JSM request (project type `service_desk`) whose request type name is **"Evaluation referral"**. We look the name up with `GET /rest/servicedeskapi/request/{key}?expand=requestType`, falling back to `GET /rest/servicedeskapi/servicedesk/{sd}/requesttype/{id}`.
2. The issue type is named **"Evaluation referral"**.
3. The issue has the label **`evaluation-referral`**.

Issues that carry `constellate-case` or one of the child labels are never treated as referrals.

### Parsing
The description (ADF) is converted to text, and the summary is appended. The parser reads lines such as:

```
Child ref: SYN-0007
Age: 9
Grade: 4
Reason for referral: Difficulty finishing written work in class
Referred by: School counsellor
```

It accepts several label variants (see `FIELD_PATTERNS` in `logic.js`).
- A `SYN-` ref anywhere in the text is used if there is no explicit line. If there is no ref at all, `SYN-<last 4 digits of the referral issue id>` is generated.
- Free text is scrubbed of email addresses and phone numbers and capped at 500 characters.
- The referral description is **not** copied to the case. Only the parsed fields are copied.

### `createCaseFromReferral(opts)`
This is exported from `src/intake/referral.js` and `src/intake/index.js`, so the seed (workstream E) can use the same path.

```js
import { createCaseFromReferral } from '../intake';
const r = await createCaseFromReferral({
  referral: null,                          // or { key, id } to link + set referralKey
  descriptionText: '',                     // optional text to parse
  fields: { childRef: 'SYN-0007', ageYears: 9, grade: '4', referralReason: '...', referralSource: 'Seed' },
  caseData: { parentFormStatus: 'received', parentRatings: {...} },   // merged into constellate.case
  projectKey: 'CNST',                      // default: KVS config:projectKey, else CNST
  extraLabels: ['constellate-seed'],
});
// → { caseKey, caseId, childRef, projectKey, children: {parentForm:{key,id}, ...}, linked, warnings }
```

Steps:
1. Find issue types with `GET /rest/api/3/issue/createmeta/{project}/issuetypes`. The case uses "Task", or the first standard type. The children use the sub-task type.
2. Create the case: summary `Evaluation case — SYN-0007 (Synthetic)`, labels `constellate-case` and `synthetic`, and a synthetic notice in the description.
3. Set the issue property `constellate.case`.
4. Create the 4 sub-tasks from `CHILD_ITEMS`, each with its label plus `synthetic`.
5. Link the referral to the case with the issue link type "Relates".
6. Comment on the case.

The handler also comments on the referral. Failures to create a child item or a link are returned as `warnings` and shown in the comment.

### Idempotency
Events are delivered at least once and can take up to 3 minutes to arrive. Four guards prevent duplicate cases:
1. Events where `ignoreSelf` or `selfGenerated` is set are skipped.
2. The referral issue property `constellate.referral` is set to `{status:'processing'}` before creation and `{status:'done', caseKey}` after. A later delivery that sees `processing` or `done` skips.
3. A KVS lock `referral-lock:{issueId}` is written with `keyPolicy: FAIL_IF_EXISTS` and a 1 h TTL. It closes the race between two concurrent deliveries.
4. On failure, the property becomes `{status:'error', error}`, the lock is released, and the referral gets a comment that explains the failure. There are no silent failures.

---

## 2. Rovo agent: Intake Coordinator

| Setting | Value |
|---|---|
| `rovo:agent` key | `intake-coordinator` |
| Name | "Intake Coordinator" |
| Prompt | `resource:intake-agent;prompts/intake-coordinator.txt`, stored at `forge-app/resources/intake-agent/prompts/` |
| Actions | the five actions in section 3 |
| Skills | `constellate-case-intake` |

**Role:** the agent helps clinicians and intake coordinators get a case ready.
- It always states that the data is synthetic.
- It never offers a clinical determination.
- It calls scores "draft scores for clinician review".
- It treats informant differences as prompts for the clinician to explore.
- It never asks for personal details.

**Conversation starters:**
- "What is still missing for this case?"
- "Summarize the status of this case"
- "Do the parent and teacher ratings disagree?"
- "Draft a reminder for the teacher form"
- "Generate the pre-assessment brief"

**To use it:** open Rovo Chat, then Browse agents, enable **Intake Coordinator**, and ask from a case work item.

---

## 3. Reusable actions

Every action accepts `caseKey` (string, optional), which defaults to `payload.context.jira.issueKey`.
- A child item key resolves to its parent case.
- A referral key resolves to the case it created, through `constellate.referral.caseKey`.
- Errors come back as `{ error: true, message }` and are never thrown.

| Action key | Verb | Function key | Handler | Returns |
|---|---|---|---|---|
| `check-case-completeness` | GET | `intake-completeness` | `checkCaseCompleteness` | `{caseKey, childRef, ready, items:[{id,label,done,detail}], missing, scoringStage, message}` |
| `flag-informant-conflicts` | GET | `intake-conflicts` | `flagInformantConflicts` | `{available, threshold, domains:[{domain,label,parent,teacher,difference,conflict,explanation}], conflicts, message}`. Extra input: `threshold` (number). |
| `draft-teacher-reminder` | GET | `intake-reminder` | `draftTeacherReminder` | `{needed, sent:false, text, message}`. The text contains the pseudonymous ref only and is never sent. |
| `summarize-case-status` | GET | `intake-summary` | `summarizeCase` | `{summary, scoringStage, agreement, conflicts, missing}` |
| `generate-preassessment-brief` | CREATE | `intake-brief` | `generatePreassessmentBrief` | `{destination:'confluence'\|'jira-comment', url?, pageId?, teamworkGraph, message}` |

**Scoring stage:** one of `no-item` → `awaiting-drawing` → `awaiting-draft` → `draft-pending-review` → `reviewed` | `draft-rejected`.
- Drafts are read from `constellate.draftScore` on the score item.
- Approved results are read from the KVS record `review:{scoreIssueId}`.

**Agreement:** the share of elements the clinician accepted unchanged, out of the review record's elements.

**Automation note:** "Agents triggered by automation rules will not invoke actions with actionVerb CREATE …" So the brief action works from chat, but not from an automation-triggered agent.

### Security
- Reads go through `asUserOrApp()`. It calls `api.asUser()` so Jira enforces the invoking user's permissions: a user who cannot see a case gets "not found".
- If the runtime cannot make the call as the user, the request is retried with `asApp()` and a warning is logged. The Forge docs describe `asUser()` for UI-kit modules and don't say anything about action functions, so **verify this on the demo site**. Look for `asUser() request failed` in `forge logs`.
- Writes (comments, page, links, properties) use `asApp()`, after the user-scoped read has succeeded.

---

## 4. Pre-assessment brief (Confluence)

The brief is built by `src/brief/render.js`, which is pure and unit-tested, and published by `src/brief/publish.js`.

**Page:**
- Space: KVS `config:confluenceSpaceKey`, default `CNST`. The `spaceId` comes from `GET /wiki/api/v2/spaces?keys=`.
- Title: `Pre-assessment brief — SYN-0007 (Synthetic)`.
- If a page with that title already exists, a new version is written with `PUT /wiki/api/v2/pages/{id}`. Otherwise the page is created with `POST /wiki/api/v2/pages`.
- Body: storage format. All calls use `api.asApp().requestConfluence`.

**Sections:**
- a synthetic banner (warning macro)
- the referral summary table
- informant forms (status, scale, completion)
- informant agreement (domain table plus explanations)
- **Complex figure, clinician-approved score.** This comes **only** from the review record: final total, decision, agreement, and the table of changed elements.
- **Draft score, pending clinician review.** This is a separate note panel, shown only while no review exists.
- the intake checklist
- next steps

**After publishing:**
- A Jira **remote link** from the case to the page, with `globalId: constellate-brief-{pageId}`, so re-runs upsert it.
- A case comment.
- The case property `constellate.brief` = `{kind:'confluence', pageId, url, spaceKey, title, createdAt, updatedAt}`.
- A guarded Teamwork Graph push (section 5).

**Fallback:** this applies when `requestConfluence` throws, returns 401, 403 or 404, the space is missing, or any other error occurs.
- The whole brief is posted as an **ADF comment** on the case, with an info panel that explains why.
- `constellate.brief.kind` is set to `'jira-comment'`.
- The action returns a clear message, for example "Confluence is not connected for Constellate on this site (HTTP 401). A site admin can connect the app to Confluence …".

**Manifest:** add this to `app:` (the `# APP-LEVEL:` block in `manifest-parts/intake.yml`):
```yaml
app:
  compatibility:
    jira:
      required: true
    confluence:
      required: false
```
- The app is installed into Jira first. Then an admin connects or installs it into Confluence on the same site.
- Once deployed, the `compatibility` object can't be removed, so add it **before** the first production install.
- Per the docs, multi-product apps can be listed on Marketplace only as paid apps. That doesn't affect distribution by installation link.

**Scopes:** `read:space:confluence`, `read:page:confluence`, `write:page:confluence`.

---

## 5. Teamwork Graph (stretch): verdict **feasible, implemented behind a guard**

### What we did
1. We added a `graph:connector` module, `constellate-graph`, with:
   - `objectTypes: [atlassian:document]`
   - capabilities `replicatesPermissions: false`, `syncFidelity: append`, `supportsIncrementalSync: false`
   - no auth, no config form
   - `datasource.onConnectionChange` → function `graph-connection` (`onGraphConnectionChange`)
2. `onConnectionChange` stores `connectionId` in KVS `config:twgConnectionId` on `CREATED`/`UPDATED`, and deletes it on `DELETED`.
3. After each brief is published to Confluence, `pushBriefToGraph()` calls `graph.setObjects({ connectionId, objects: [doc] })` from `@forge/teamwork-graph` 5.4.1.
   - `doc` is an `atlassian:document` with id `constellate-brief-{caseKey}`.
   - It has `updateSequenceNumber = timestamp`, the page URL and title, and permissions `ATLASSIAN_WORKSPACE`.
   - It has `associations.set = [{associationType: 'issueIdOrKeys', values: [caseKey]}]`, which the docs list as "Jira work item associated with a document".
4. The push is guarded:
   - With no connection, it returns `{pushed:false, reason}`.
   - SDK errors and rejections are logged and returned. It never throws.
   - The brief action's result includes `teamworkGraph: {pushed, reason?}`.
5. Scopes: `write:object:jira`, `read:object:jira`, `delete:object:jira`, which are the connector's documented scopes.

### What the admin must do
Admin → **Apps** → the site → **Connected apps** → Constellate → **View app details** → **Connections** tab → Teamwork Graph connectors → **Connect**. This is a one-time step. Briefs generated before the connection are not back-filled; re-running the brief action pushes them.

### Limits and caveats (from the docs)
- **Product:** connectors are only available for apps installed into Jira. Ours is.
- **Health data:** the connector policy says not to store regulated health data or GDPR special-category data in Teamwork Graph. Our data is synthetic. By design, the object carries **metadata only**: title, link, the pseudonymous ref, and a fixed description. It carries no ratings, scores or free text, so the design would still respect the policy with real data. **Confirm this policy with Atlassian before any real clinical deployment.**
- **Permissions:** without end-user OAuth, object permissions must be workspace-scoped (`ATLASSIAN_WORKSPACE`), so every user on the site can discover the brief through search and Rovo.
- **Querying:** the document→work-item association "may not have a queryable relationship yet" through the Teamwork Graph API. The object does surface in Atlassian Search, Rovo Chat and Rovo agents. We don't read Teamwork Graph back, so we need no `read:graph:*` scopes and no org-admin install requirement.
- **Release status:** the module page shows no EAP or Preview label, and the tutorial says connectors are "under active development". The manifest passes `forge lint` with CLI 16.0.0. A real push hasn't been verified on a site yet, because this workstream doesn't deploy. Check this during the demo-site install.
- **No direct page association:** there is no `atlassian:document` → Confluence page association type. The Jira remote link from section 4 provides the Jira↔Confluence edge.

---

## 6. `rovo:skill` `constellate-case-intake` (Preview)

- **Location:** `forge-app/skills/constellate-case-intake/SKILL.md`. The frontmatter `name` equals the directory name.
- **Dependencies:** the 5 intake actions.
- **Use:** any agent in the app can reuse it; the Intake Coordinator lists it under `skills`.
- **Deadline note:** from Jan 5, 2027, apps with `rovo:skill` must define `app.rovo` metadata. That is after the Codegeist deadline, but it is needed for later deploys.

---

## 7. Storage keys and properties added by this workstream

| Where | Key | Value |
|---|---|---|
| Referral issue property | `constellate.referral` | `{schema, status:'processing'\|'done'\|'error', caseKey?, childRef?, matchedBy?, startedAt, finishedAt?, error?}` |
| Case issue property | `constellate.brief` | `{schema, kind:'confluence'\|'jira-comment', pageId?, url?, spaceKey?, commentId?, title, createdAt, updatedAt, synthetic}` |
| Case issue property | `constellate.case.referralKey` | additive field: the referral that created the case |
| KVS | `referral-lock:{issueId}` | short-lived lock, 1 h TTL |
| KVS | `config:twgConnectionId` | Teamwork Graph connection id |
| KVS | `config:conflictThreshold` | optional number, default 1.0 |

## 8. Wiring (lead)
- Add `export * from './intake';` to `forge-app/src/index.js`.
  - `forge lint` does not follow `export *` when it checks handlers. The verification used explicit named re-exports, so prefer: `export { referralHandler, checkCaseCompleteness, flagInformantConflicts, draftTeacherReminder, summarizeCase, generatePreassessmentBrief, onGraphConnectionChange } from './intake';`
- Merge `manifest-parts/intake.yml`: modules, functions, resources, scopes, and the APP-LEVEL `compatibility` block.

## 9. Manual test plan (demo site)
1. Create a work item with the label `evaluation-referral` (or a JSM "Evaluation referral" request) and this description: `Child ref: SYN-0101 / Age: 8 / Grade: 3 / Reason: difficulty finishing written work`.
2. Within about 3 minutes, check for three things:
   - a case `Evaluation case — SYN-0101 (Synthetic)` with 4 sub-tasks
   - a "Relates" link
   - comments on both issues
3. Rovo Chat → Intake Coordinator, on the case: ask "What is still missing?", then "Draft a reminder for the teacher form".
4. "Generate the pre-assessment brief". Check that the Confluence page exists in space CNST, with a remote link on the case. Then disconnect Confluence and run it again: the brief should arrive as a comment, with a message explaining why.
5. Connect the Teamwork Graph connector and regenerate the brief. In the result, `teamworkGraph.pushed` should be `true`.
