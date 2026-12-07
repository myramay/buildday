# FORGE_NOTES — verified Forge facts for the Constellate Codegeist build

Researched 2026-12-05 from developer.atlassian.com (Forge CLI 16.0.0). The YAML in the sections below is quoted verbatim from the docs, with URLs.

## Decisions derived from these notes (lead)

1. **Assignable agent = `rovo:agentConnector`.** A2A 1.0 over JSON-RPC, served by our remote at `scoring-service` `/a2a/json-rpc`.
   - Assignment calls the remote and never fires a Forge function.
   - The remote verifies the Forge Invocation Token (FIT).
   - It reads Jira with `x-forge-oauth-user` and writes with `x-forge-oauth-system`, against `https://api.atlassian.com/ex/jira/{cloudId}`.
   - The task conversation is private to the user, so the agent **must post a Jira comment** itself.
2. **Reusable Rovo actions** use manifest key `action` (Devpost calls these "rovo:action").
   - The scoring action uses `endpoint:` → the same remote, so there is one pipeline implementation, in Python.
   - Intake actions are Forge functions.
   - A `rovo:skill` (Preview) wraps them as reusable tools.
3. **`rovo:agent` "Intake Coordinator"**, prompt in `resource:` file.
4. **Rovo needs an enterprise site**, so use the demo site `one-atlas-lorb.atlassian.net`:
   - install: `forge install --demo-site`
   - upgrade: `forge install --demo-site --upgrade`
5. **Judges must install the production environment.** Non-production agent invocations fail for non-contributors. Run `forge deploy -e production`, then use Developer console → Distribution → Sharing to get the installation link.
6. **Statuses and workflow:** find transitions by target status name, never by hard-coded id.
   - Setup creates the statuses where possible.
   - Otherwise the admin setup page shows a checklist.
   - If no transition exists, the agent falls back to a label plus an issue property, and says so in its comment.
7. **Confluence** needs `app.compatibility` (`jira: required`, `confluence: optional`) and scope `write:page:confluence`. The docs say "paid listings only" for Marketplace. We test this on the demo site; the fallback is the brief as a Jira comment plus attachment.
8. **Storage:** `@forge/kvs` for config and review records. Records are a small dataset, so the dashboard aggregates them in a resolver. We avoid Forge SQL because it forces a major-version upgrade plus migrations and adds setup risk.
9. **Teamwork Graph:**
   - Push: `graph:connector` + `@forge/teamwork-graph` `setObjects` with an `atlassian:document` associated to the case issue. An admin must click Connect once.
   - Read: `requestTeamworkGraph`, which is Preview, needs an org admin and uses curated queries only.
   - Status: stretch goal.
10. ADF `media` nodes need a Media Services id, so comments **link** to the annotated-image attachment instead of embedding it. The issue panel renders the image itself.
11. Plain functions time out at 25 s. Use `@forge/events` Queue consumers (up to 900 s) for long work. A2A sync replies must arrive within 55 s, so work runs async on the remote.
12. Secrets go in with `forge variables set --encrypt -e <env> KEY`, piping the value via `--read-secret-value`. Read them from `process.env`. Redeploy after setting.

---

# Part 1 — Rovo agents, actions, skills, agentConnector

All YAML below is quoted verbatim from the cited page (fetched via curl, HTML→text). "Last updated" dates are as shown on each page.

---

## 1. `rovo:agent` module

URL: https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-agent/ (Last updated Oct 2, 2026). The page has no Preview label, so the module is GA. The `skills` property is part of the rovo:skill Preview.

### Keys
| Key | Type | Req | Notes |
|---|---|---|---|
| key | string | Yes | unique in manifest, regex `^[a-zA-Z0-9_-]+$` |
| name | string | Yes | **max 30 chars** |
| description | string | No | shown to users |
| icon | string | No | `resource:<resourceKey>;<path>` or absolute URL; generic avatar fallback |
| prompt | string | Yes | inline string OR `resource:<resourceKey>;<path>` (relative-path prompt needs **Forge CLI >= 10.6.0**) |
| conversationStarters | string[] | No | |
| actions | string[] | No | `action` module keys |
| skills | string[] | No | `rovo:skill` keys, unique (Preview) |
| followUpPrompt | string | No | singular name `followUpPrompt` (not "followUpPrompts") |

The schema has no explicit length limit for prompts. The doc warns that long inline prompts inflate manifest size and points to "Manifest size best practices". The schema has no scopes key; scopes come from what the actions call.

Verbatim example (prompt as resource):
```yaml
modules:
  rovo:agent: 
    - key: risk-agent
      name: "My Risk Register Assistant"
      description: A Rovo Agent that helps you manage your project risks
      icon: resource:example-resource;icons/risk-agent.svg
      prompt: resource:agent-resource;prompts/agent-prompt.txt
      conversationStarters:
        - Fetch my active project risks
        - Fetch my highest priority risks
        - Create a new risk
      actions:
        - fetch-all-risks
        - fetch-risk-by-priority
        - create-risk
        - update-risk
resources:
  - key: example-resource
    path: static/hello-world/build
  - key: agent-resource
    path: resource/agent
```
The doc says: "Here agent:prompt refers to following string resource: resource/agent/prompts/agent-prompt.txt".

The page lists these interaction points. The **work-item assignment surface is not listed for `rovo:agent`.**
- Forge bridge `rovo` API, which opens Rovo chat
- Chat side panel (Jira and Confluence)
- `/ai` in the Confluence editor and the Jira issue editor
- Automation rules (Jira and Confluence): the rule supplies an extra prompt, and the agent's output goes into smart values

Data access: an app agent sees only the site where the app is installed. Multi-app compatibility is needed to reach other products.

Hello-world tutorial manifest, verbatim from https://developer.atlassian.com/platform/forge/build-a-hello-world-rovo-agent/ (Last updated Nov 23, 2026). Template: `forge create --template rovo-agent-rovo`. Requires CLI >= 10.3.0, and >= 10.8.0 for the templates.
```yaml
modules:
  rovo:agent:
    - key: hello-world-agent
      name: Hello world agent
      description: An Agent for testing Forge agent functionality
      prompt: >
        You are a simple Rovo Agent that helps Forge developers build their first
        Agent.

        You can create Forge logs by using the hello-world-logger action.

        If the user hasn't provided a message when they ask you to create a log ask them to provide one.
      conversationStarters:
        - Log a message to Forge logs
      actions:
        - hello-world-logger
  action:
    - key: hello-world-logger
      function: messageLogger
      actionVerb: TRIGGER
      description: >
        When a user asks to log a message, this action logs the message to the
        Forge logs.
      inputs:
        message:
          title: Message
          type: string
          required: true
          description: |
            "The message that the user has requested be logged to Forge logs"
  function:
    - key: messageLogger
      handler: index.messageLogger
app:
  runtime:
    name: nodejs24.x
  id: <your app id>
```
This tutorial action has no `name`, even though the reference says `name` is required. Include `name` to be safe.

To use the agent after install, open Rovo **Chat** (top nav), then Agent selector, then **Browse Agents**, find the agent and click **Enable**, then select it.

---

## 2. `action` module (current name is `action`, not `rovo:action`)

URL: https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-action/ (page title "Action", Last updated Aug 3, 2026). The Rovo modules nav lists "Action". The Devpost rules say "rovo:action", but the manifest key is **`action`**.

| Key | Type | Req | Notes |
|---|---|---|---|
| key | string | Yes | regex `^[a-zA-Z0-9_-]+$` |
| name | string | Yes | shown in UI |
| function **or** endpoint | string | Yes | Forge function key, or a Forge Remote `endpoint` key |
| actionVerb | string | Yes | `GET`, `CREATE`, `UPDATE`, `DELETE`, `TRIGGER`. **"Agents triggered by automation rules will not invoke actions with actionVerb CREATE, UPDATE, DELETE, and TRIGGER."** |
| description | string | Yes | the LLM uses it to decide when to call the action |
| inputs | object | Yes | `inputName: {title, type, required, description}` |

- Input `type` is one of `string`, `integer`, `number`, `boolean`. Each input has `title`, `type`, `required` and `description`.
- Limit: "The Rovo Agent action module can only handle data up to 5 MB".

Verbatim (Forge function):
```yaml
modules:
  action:
    - key: fetch-timesheet-by-date
      name: Fetch timesheet by date
      function: getTimesheetByDate
      actionVerb: GET
      description: |
        Retrieve a user's timesheet based on a date
      inputs:
        timesheetDate:
          title: Timesheet Date
          type: string
          required: true
          description: "The date that the user wants a timesheet for"
  function:
    - key: getTimesheetByDate
      handler: index.getTimesheetByDate
```
Verbatim (Forge Remote endpoint). The doc writes `remote:` (singular) here. The top-level key elsewhere is `remotes:`.
```yaml
modules:
  action:
    - key: log-time
      endpoint: logTime
      name: Log time
      actionVerb: CREATE
      description: |
        Log some time for the user against a Jira issue
      inputs:
        issueKey:
          title: Jira Issue Key
          type: string
          required: true
          description: "The jira issue to log time against"
        time:
          title: Time to log in minutes
          type: integer
          required: true
          description: "The number of minutes to log"
  endpoint:
    - key: logTime
      remote: timesheetapp
      route:
        path: log-time
      auth:
        appUserToken:
          enabled: true
        appSystemToken:
          enabled: false
remote: 
  - key: timesheetapp
    baseUrl: "https://backend.timesheetapp.com"
```

Handler: `export function logTime (payload, context) {...}`.
- `payload` contains the inputs as top-level keys plus `payload.context`. Jira example (verbatim keys): `cloudId`, `moduleKey`, `jira: { url, resourceType: "issue", issueKey, issueId, issueType, issueTypeId, projectKey, projectId }`.
- `context` contains the user's `accountId`.
- Doc warning: "Your app should never rely on values passed as inputs to perform critical checks like authorization. If you need a user's accountId read it from the context."

Return value: "Your function can return any string or JSON object, which the Agent will interpret and transform into a natural-language response".

Reuse across agents:
- Within one app, multiple `rovo:agent`s can list the same action key.
- To expose actions to **customer-built agents** (Rovo Studio) or third-party MCP clients, use `rovo:mcp` (Preview). It has `key`, `name` (max 30), and `tools` (action keys, each key under 64 chars, at most 50). At most one `rovo:mcp` per app.
- Source: https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/ (Last updated Nov 24, 2026).

### `rovo:skill` (Preview)
URL: https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-skill/ (Last updated Nov 24, 2026).

The doc says Preview is "fully supported" and deployable to dev, staging and prod.

Keys:
- `key`
- `source.dir`: must contain `SKILL.md`
- `dependencies.tools[]`: action keys from the same app

SKILL.md frontmatter:
- `name`: 1–55 chars, lowercase/digits/hyphens, must equal the directory name
- `description`: 1–1024 chars, 50 or more recommended
- optional `compatibility`, `metadata`, `license`, `allowed-tools`. If `allowed-tools` is set, it must include every dependencies tool.

Limits and status:
- The body should be 500 lines or fewer.
- The directory must be 100 MB or less.
- Scripts and skill-to-skill dependencies are not supported.
- **From Jan 5, 2027**, apps with `rovo:skill` or `rovo:mcp` must define `app.rovo` metadata, which includes a `tag`.

Verbatim:
```yaml
modules:
  function:
    - key: get-project-issues-function
      handler: src/index.getProjectIssues

  action:
    - key: get-project-issues
      name: Get project issues
      function: get-project-issues-function
      actionVerb: GET
      description: Retrieve Jira issues for a project
      inputs:
        projectKey:
          title: Project key
          type: string
          required: true
          description: The key of the Jira project to retrieve issues from

  rovo:skill:
    - key: jira-issue-analyst
      source:
        dir: skills/jira-issue-analyst
      dependencies:
        tools:
          - get-project-issues

  rovo:agent:
    - key: issue-analyst-agent
      name: Issue analyst
      description: An Agent that analyzes work in a Jira project
      prompt: Help users understand the status of work in their Jira projects.
      skills:
        - jira-issue-analyst
```
The doc says: "The rovo:skill module doesn't introduce additional scopes or a separate consent step."

---

## 3. Assignable agents in Jira: `rovo:agentConnector`

**Answer:**
- A **Forge-hosted `rovo:agent` cannot be assigned a work item.** None of its documented surfaces include assignment.
- **Assignable agents are `rovo:agentConnector`**, which wraps an agent you host remotely and talks A2A 1.0 JSON-RPC.
- Assignment does NOT fire a Forge function. Jira calls your remote's JSON-RPC endpoint with `SendMessage` (or `SendStreamingMessage` when streaming), and `invocationType: "ISSUE_ASSIGNMENT"`.

Sources:
- Module ref: https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-agent-connector/ (Last updated Oct 9, 2026)
- Guide: https://developer.atlassian.com/platform/forge/remote-agents-in-jira/ (Last updated Nov 27, 2026)

**Status:**
- Neither the page title nor the nav label marks the connector as Preview or EAP. Sibling pages carry an explicit "(Preview)" label ("Rovo Skill (Preview)", "Rovo MCP (Preview)"), so the connector appears to be GA.
- No opt-in is documented.
- The guide says the app is installable "into any Jira Cloud site, and (optionally) published on the Atlassian Marketplace".
- The A2A 0.3 variant page (/remote-agents-in-jira-a2a-0.3/) now returns only nav. **A2A version must be `'1.0'`** ("The only valid value is 1.0").

Doc quote: "Once a remote agent is registered, users can interact with them in a similar manner to other users and Rovo agents: assigning them work items, @mentioning them in comments, and chatting with them via the Rovo Chat panel."

### Schema (keys)

`rovo:agentConnector[]`:
- `key` (req)
- `name` (req, max 30)
- `description`
- `icon`
- `conversationStarters[]`
- `productContexts[]` (req; **only `jira`**)
- `protocols.agent2Agent.version` (req, `"1.0"`)
- `protocols.agent2Agent.jsonRpcTransport.endpoint` (req, an `endpoint` module key)
- `protocols.agent2Agent.jsonRpcTransport.streaming` (bool, default false; uses SSE)

The connector has no prompt and no actions, because your remote owns the reasoning loop.

### Manifest, verbatim from the guide's appendix (remote-agents-in-jira)
```yaml
app:
  id: 324888fb-c374-44d3-aff5-2daa24721084
  name: your-awesome-app

modules:
  rovo:agentConnector:
    - key: your-awesome-agent
      name: Your Awesome Agent
      description: An awesome agent that you built
      icon: resource:agent-resources;icons/your-agent.svg
      productContexts:
        - jira
      protocols:
        agent2Agent:
          version: "1.0"
          jsonRpcTransport:
            endpoint: a2a-json-rpc-endpoint

  trigger:
    - key: installed-trigger
      endpoint: installed-endpoint
      events:
        - avi:forge:installed:app

  jira:adminPage:
    - key: configuration-page
      resource: config-page
      title: Awesome Agent Configuration
      render: native
      resolver:
        endpoint: config-endpoint
      useAsConfig: true

  endpoint:
    - key: a2a-json-rpc-endpoint
      remote: agent-remote
      route: /a2a/json-rpc
      auth:
        appSystemToken:
          enabled: true
        appUserToken:
          enabled: true
    - key: installed-endpoint
      remote: agent-remote
      route: /atlassian/installed
    - key: config-endpoint
      remote: agent-remote
      route: /atlassian/config

remotes:
  - key: agent-remote
    baseUrl: https://youragent.com
    operations:
      - compute
      - storage

resources:
  - key: agent-resources
    path: static/agent

permissions:
  scopes:
    - read:app-system-token
    - read:app-user-token
    - read:jira-work
```
The guide uses `route: /a2a/json-rpc`. The module ref, the endpoint ref and the official sample use `route:\n  path: /a2a/json-rpc`. **Use the `route: { path: ... }` form**, which matches the endpoint reference (`route | {path:string}`).

### Official sample (atlassian-labs)

Repo: https://github.com/atlassian-labs/explore-forge-remote-agent ("Exploratory app for Assignable Agents", pushed 2026-12-03, Apache-2.0). A fork, ibuchanan/explore-jira-agent-assignment, is linked from the module page.
- Layout: `apps/forge` (manifest), `apps/remote` (TS A2A server that validates the FIT), `apps/scenarios` (YAML simulator).
- Dev tooling: Cloudflare Quick Tunnel, plus `REMOTE_BASE_URL` set as a Forge env var.
- The sample also declares `protocols.agent2Agent.extensions`, which is **not in the module reference** (undocumented).

Verbatim `apps/forge/manifest.yml`:
```yaml
app:
  id: ari:cloud:ecosystem::app/252214cd-6790-4c66-bf0a-5d07a5b779af
  runtime:
    name: nodejs24.x
environment:
  variables:
    - REMOTE_BASE_URL
modules:
  # See: https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-agent-connector
  rovo:agentConnector:
    - key: minimal-connector
      name: Agent Simulator
      icon: resource:agent-resources;icons/agent-robot.svg
      description: Simulates a completed task to verify the A2A connection.
      productContexts:
        - jira
      protocols:
        agent2Agent:
          version: "1.0"
          jsonRpcTransport:
            endpoint: a2a-json-rpc
            streaming: true
          extensions:
            - uri: https://a2ui.org/a2a-extension/a2ui/v0.9
              description: A2UI
              required: false
            # The state-reason extension name is a temporary placeholder and is not settled.
            - uri: https://atlassian.com/a2a/ext/state-reason/v1
              description: Agent session state reason
              required: false
  # See: https://developer.atlassian.com/platform/forge/manifest-reference/endpoint
  endpoint:
    - key: a2a-json-rpc
      remote: minimal-agent-remote
      route:
        path: /a2a/json-rpc
      # Jira forwards the invoking user's token in `x-forge-oauth-user` on message
      # and task requests, so the remote can call the Jira REST API as that user.
      auth:
        appSystemToken:
          enabled: true
        appUserToken:
          enabled: true
# See: https://developer.atlassian.com/platform/forge/manifest-reference/remotes
remotes:
  - key: minimal-agent-remote
    baseUrl: ${REMOTE_BASE_URL}
permissions:
  scopes:
    # Required because `productContexts` includes `jira`: the remote reads
    # Jira work items (the `read` step of the jira-callback scenario calls
    # GET /rest/api/3/issue/{key}).
    - read:jira-work
    # Needed for the `x-forge-oauth-user` and `x-forge-oauth-system` headers
    # (see `auth` on the endpoint and the remote): the user token and the
    # app's own token.
    - read:app-user-token
    - read:app-system-token
resources:
  - key: agent-resources
    path: resources
```

### Scopes
- `read:jira-work` is **required** ("required for the agent to function correctly").
- `read:app-system-token` and `read:app-user-token` are needed for the token headers.
- Add write scopes for anything your remote does in Jira. For our case: `write:jira-work` (comments, field edits, transitions). Attachment download is covered by `read:jira-work`.
- New scopes require a redeploy and an install **upgrade** with consent.

### Auth
- **Jira to remote:** a Forge Invocation Token (FIT) in `Authorization`. The remote must verify it via JWKS, as described in "Verifying remote requests". Webhooks are verified the same way.
- **Remote to Jira:** set `endpoint.auth.appSystemToken.enabled` and/or `appUserToken.enabled`.
  - `x-forge-oauth-system` is sent on all requests and acts as the app system user. Use it for writes you want attributed to the app.
  - `x-forge-oauth-user` is sent on message and task requests and acts as the invoking user. Use it for reads; it respects that user's permissions.
  - Both tokens have a **4 h TTL**.
  - Call Jira through `https://api.atlassian.com/ex/jira/{cloudId}/rest/api/3/...`. The `cloudId` comes from the install event `context` (`ari:cloud:jira::site/{cloudId}`).

### Protocol: JSON-RPC 2.0 / A2A 1.0

Methods your remote must implement:
- `SendMessage`
- `GetTask`, used for polling. It is required even with streaming.
- `CancelTask`
- `SendStreamingMessage` and `SubscribeToTask`, if you enable streaming

Initial message: `params.message.parts = [{text}, {data}]`, with `role: "ROLE_USER"` and a `messageId`. There is no `contextId` on a new assignment.

Data fields:
- `userAccountId`
- `agentAccountId`
- `invocationType`: one of `ISSUE_ASSIGNMENT`, `ISSUE_COMMENT_MENTION`, `ISSUE_WORKFLOW_ASSIGNMENT`, `ISSUE_MANUAL_TRIGGER`, `AUTOMATION`
- `issue.id`
- `issue.fields.key`, `summary`, `description` (plain text converted from ADF)
- `comment.{id,body}`
- `automation.prompt`

**Attachments and other fields are NOT sent.** You must fetch them via REST.

Verbatim assignment request data part:
```json
          "data": {
            "userAccountId": "22222",
            "agentAccountId": "11111",
            "invocationType": "ISSUE_ASSIGNMENT",
            "issue": {
              "id": "21930",
              "fields": {
                "key": "AW26-11",
                "summary": "QA checkout flow updates",
                "description": "Perform a comprehensive QA review..."
              }
            }
          }
```

Response:
- Return `result.task` with your own new `id`, a new `contextId`, and `status.state` (`TASK_STATE_WORKING` etc.).
- `status.message` has `role: "ROLE_AGENT"`, `parts[{text}]`, `messageId`, `taskId` and `contextId`, plus `timestamp`.

States:
- Active: SUBMITTED, WORKING, UNSPECIFIED
- Interrupted: INPUT_REQUIRED, AUTH_REQUIRED
- Terminal: REJECTED, COMPLETED, CANCELED, FAILED

Jira polls `GetTask` while a task is active. The final message, which may be markdown, is shown to the user.

Task-handling rules:
- **Task conversation is private to the user.** Status and messages are "not automatically copied to the work item", so to leave a visible comment you must post one via REST.
- There can be only one active task per context.
- After you complete a task, the agent stays assigned to the work item.

Timeouts:
- Sync request: 55 s. SSE: 900 s.
- Overall: 30 min for a chat interaction, **60 min** for a work-item interaction.

Error codes: -32001 TaskNotFound, -32002 TaskNotCancelable, -32004 UnsupportedOperation.

### Gotchas
- Adding a connector makes the **app system user non-mentionable**; the connector user becomes mentionable instead. The CLI (13.3+) asks for approval at deploy time.
- **"Non-production apps might fail during the invocation if the user triggering the agent is not a contributor to the app."**
  - Error text: "I couldn't finish working because of a technical problem on my end…"
  - Fix: add the user as a contributor, or deploy and share the **production** environment.
  - This matters for judges installing via a distribution link.
- Jira triggers besides assignment: comment @mention, workflow transition binding, manual trigger, Automation.
- A community post says assignment requires the agent's "Work item" surface under Configuration → Surfaces. This is a forum claim and unverified.

### Jira event fallback (for non-connector designs)
Source: https://developer.atlassian.com/platform/forge/events-reference/jira/
- `avi:jira:assigned:issue` exists. It is "sent when a user is assigned or unassigned from an issue". The changelog `to`/`from` hold assignee accountIds. Scope: `read:jira-work`. An `avi:jira:updated:issue` event is also sent.
- Also available: `avi:jira:mentioned:issue`, `avi:jira:created:attachment`, and comment mention events.

---

## 4. Scopes / Rovo enablement / dev sites

Scopes:
- `rovo:agent`, `action`, `rovo:skill` and `rovo:mcp` declare no Rovo-specific scope. You declare the product scopes your actions use, for example `read:jira-work` and `write:jira-work`.
- The connector requires `read:jira-work`.

Rovo must be active on the site. The hello-world tutorial says: "To add a new Agent to Rovo, you must have Rovo activated." The agent must also be **enabled** in Chat → Browse Agents.

Dev sites:
- Developers report that free developer sites lack Rovo Chat and Agents. Several Codegeist 2026 community threads say this, e.g. https://community.developer.atlassian.com/t/rovo-chat-agents-not-available-on-free-developer-site-for-codegeist-2026/103526. A reply says Rovo is offered only on Standard, Premium and Enterprise plans.
- **Fix: a Forge demo site.** https://developer.atlassian.com/platform/forge/provision-a-demo-development-site/ (per search summary) says it "includes enterprise editions of Jira, Confluence, Jira Service Management, and Rovo".
  - Steps: `forge site provision`, then `forge deploy`, then `forge install --demo-site` (`-d`).
  - One active demo site per developer, which lasts 90 days. CLI ref: https://developer.atlassian.com/platform/forge/cli-reference/site-provision/

Acceptable Use: Atlassian safety-screens agents and may block deployment.

---

## 5. Codegeist 2026 (https://codegeist2026.devpost.com/rules)

- Submissions close **Tue Dec 22, 2026 12:00 pm PT**. Judging runs Jan 5 – Feb 3, 2027. Winners are announced around Feb 15, 2027.
- **Best Agents – Rovo/Assignable agents** bonus: $1,500 × 6.
  - Verbatim: "All Eligible Submissions that's a Forge app including the rovo:agent module, the rovo:agentConnector module, or apps with reusable rovo:skill and rovo:action modules that other agents can invoke as tools."
  - The separate "Best app with Atlassian MCP" bonus covers `rovo:mcp`.
- Prize limits: one Grand Prize plus one Bonus per submission. Select the bonus on the form and "Provide any applicable write-up associated with the Bonus Prize selected."
- Judges need an **installation link**; see https://developer.atlassian.com/platform/forge/distribute-your-apps/#start-sharing-your-app.
- Criteria, equally weighted: Technological Implementation, Design, Potential Impact, Innovation, Presentation (video end-to-end).

---

## Recommended design: assignable "Constellate Scoring Agent"

### Primary: `rovo:agentConnector` (true assignable agent, documented, not marked Preview)

This qualifies for Best Agents by name ("Rovo/Assignable agents").

**Manifest**
- `rovo:agentConnector`:
  - `key: constellate-scoring-agent`, `name: Constellate Scoring Agent` (30 chars or fewer)
  - `productContexts: [jira]`
  - `protocols.agent2Agent.version: "1.0"`
  - `jsonRpcTransport.endpoint: a2a-json-rpc`, with `streaming: true` optional
- `endpoint a2a-json-rpc`: `remote: constellate-remote`, `route: { path: /a2a/json-rpc }`, `auth.appSystemToken.enabled: true`, `auth.appUserToken.enabled: true`
- `remotes`: `constellate-remote` with `baseUrl: https://<your-https-host>` and operations `[compute, fetch]`
- `trigger` on `avi:forge:installed:app`, pointing to an installed endpoint that stores `cloudId`
- Scopes: `read:jira-work`, `write:jira-work`, `read:app-system-token`, `read:app-user-token`

**Remote (HTTPS service, e.g. alongside the /score service)**
1. Verify the FIT (JWKS) on every request.
2. On `SendMessage` with `invocationType == ISSUE_ASSIGNMENT`, `ISSUE_COMMENT_MENTION` or `ISSUE_WORKFLOW_ASSIGNMENT`:
   - Create a `taskId` and `contextId`.
   - Return immediately with `TASK_STATE_WORKING` and the text "Scoring <key>…". This must happen within 55 s.
   - Then work async.
3. Async job, using `x-forge-oauth-user` for reads and `x-forge-oauth-system` for writes, against `https://api.atlassian.com/ex/jira/{cloudId}`:
   - `GET /rest/api/3/issue/{key}?fields=attachment,...` → choose the attachment → `GET /rest/api/3/attachment/content/{id}` to download it.
   - POST it to `/score`.
   - `POST /rest/api/3/issue/{key}/comment` with an ADF body. This is required because the agent's task output is private to the user and is NOT copied to the work item.
   - `PUT /rest/api/3/issue/{key}` to set fields such as a score custom field.
   - `GET /rest/api/3/issue/{key}/transitions` → `POST .../transitions` to transition the issue.
4. Answer `GetTask` with the current state, then `TASK_STATE_COMPLETED` plus a markdown summary. Use `<details>` for verbose output.
   - Use `INPUT_REQUIRED` if there are no or multiple attachments.
   - Use `AUTH_REQUIRED` if the tenant is not configured or scopes are not upgraded.
   - Use `FAILED` on a /score error.
5. Implement `CancelTask`. Keep the task store durable (not in-memory). Finish within 60 min.

**Risks and mitigations**
- Requires Rovo on the site: use a demo site.
- Non-production invocations fail for non-contributors: deploy to production for the judges' install link.
- The app system user is no longer mentionable.

### Fallback A: Forge-hosted assignment trigger (no external agent protocol)

- Create a dedicated Atlassian account or bot user named "Constellate Scoring Agent".
- Add a Forge `trigger` on `avi:jira:assigned:issue`, filtered by `changelog.to == <bot accountId>` and ignoring `selfGenerated`.
- The Forge function (or the remote via `endpoint`) then does: `api.asApp().requestJira(...)` → download the attachment → `fetch` /score (declare `permissions.external.fetch.backend`) → comment, set fields, transition.
- Optional: `avi:jira:created:attachment` to rescore.
- Limitation: this is not a Rovo "agent" by itself.

### Fallback B: `rovo:agent` + reusable `action`s, optionally `rovo:skill`, to keep Best Agents eligibility

- Actions:
  - `score-work-item` (actionVerb `UPDATE`; inputs `issueKey: string required`; prefer `payload.context.jira.issueKey`) runs the whole pipeline.
  - Optionally `get-score` (`GET`).
- Users invoke it from Rovo Chat or `/ai` on the work item.
- Automation (assignee changed → "Use Rovo agent") **cannot** call CREATE, UPDATE, DELETE or TRIGGER actions. To make it assignment-driven, pair it with the Fallback A event trigger.
- Expose the actions via `rovo:mcp` (Preview) so customer agents can reuse them. Mind the 5 MB action data limit; download attachments inside the function and send only the result to the LLM.
- The `rovo:skill` (Preview) "constellate-scoring" with `dependencies.tools: [score-work-item]` satisfies the "reusable rovo:skill and rovo:action" clause.

**Recommended hackathon combo:** build the Primary connector, plus the Fallback B action/skill exposed via `rovo:mcp`. Both can share the same remote /score backend.

# Part 2 — Jira, JSM, Confluence, storage, egress

Sources: live pages on developer.atlassian.com (curl + text extraction) and the official OpenAPI specs
(`https://developer.atlassian.com/cloud/jira/platform/swagger-v3.v3.json`,
`https://developer.atlassian.com/cloud/jira/service-desk/swagger.v3.json`,
`https://dac-static.atlassian.com/cloud/confluence/openapi-v2.v3.json`).
Lines marked **[INFERENCE]** are not stated in the docs. Treat them as things to test, not as facts.

---

## 0. Manifest basics / runtime
URL: https://developer.atlassian.com/platform/forge/manifest-reference/ (updated Nov 24, 2026)
- Required top-level keys: `app`, `modules`, `permissions`. Optional: `resources`, `remotes`, `endpoint`, `providers`, `environment`, `translations`, `services`.
- `app.runtime.name` values: "`nodejs24.x`: (recommended)", `nodejs22.x`, `nodejs20.x`. Also `architecture` (`arm64` | `x86_64`, default x86_64) and `memoryMB` (128–1,024, default 512).
- The manifest file can be at most 200 KB.
- Global App example from the app-compatibility page (shows the runtime block verbatim):
```yaml
app:
  runtime:
    name: nodejs24.x
    memoryMB: 256
    architecture: arm64
  compatibility: {}
  id: '<app id>'
```
- Function module (https://developer.atlassian.com/platform/forge/manifest-reference/modules/function/): `key` (max **23 chars**), `handler: file.function`, `timeoutSeconds` (1–900; **"applies only to the scheduled triggers module and the consumer of an asynchronous event"**), `runtime.memoryMB`.
```yaml
modules:
  function:
    - key: main
      handler: index.run
      runtime:
        memoryMB: 1024
```

## 1. Issue panel / issue context / issue action + getting the issue key

### jira:issuePanel
URL: https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-issue-panel/
```yaml
modules:
  jira:issuePanel:
    - key: hello-world-issue-panel
      resource: main
      resolver:
        function: resolver
      render: native
      title: Hello World!
      icon: https://developer.atlassian.com/platform/forge/images/icons/issue-panel-icon.svg
```
- Keys: `key` (req, `^[a-zA-Z0-9_-]+$`), `resource`, `render: native` (needed for UI Kit), `resolver` `{function}` or `{endpoint}`, `title` (req), `icon` (req), `viewportSize` (small|medium|large|xlarge), `allowMultiple` (default false, up to 5 panel instances), `displayConditions`, `unlicensedAccess` (`unlicensed`, `customer`, `anonymous`).
- Extension data (`useProductContext().extension` / `view.getContext()`): `type`, `issue.id`, `issue.key`, `issue.type`, `issue.typeId`, `project.id`, `project.key`, `project.type`, `isNewToIssue`, `location`.

### jira:issueContext
URL: https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-issue-context/
```yaml
modules:
  jira:issueContext:
    - key: hello-world-issue-context
      resource: main
      resolver:
        function: resolver
      render: native
      title: Hello World!
      description: A hello world issue context.
      label: Hello World!
```
- Keys: `key`, `resource`, `render`, `resolver`, `title` (req), `label` (req), `icon`, `status` (`{type: badge|lozenge|icon, value:{label,...}}`), `displayConditions`, `dynamicProperties: {function}`.

### jira:issueAction
URL: https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-issue-action/
```yaml
modules:
  jira:issueAction:
    - key: hello-world-issue-action
      resource: main
      resolver:
        function: resolver
      render: native
      title: Hello World
```
- `viewportSize`: small|medium|large|xlarge|max|resizable (Preview)|{width,height} (Preview). Extension data is the same as for issuePanel (`issue.key`, `project.key`, ...). Platform context also has flat `issueKey`, `projectKey`.

### Frontend: reading the issue key
URL: https://developer.atlassian.com/platform/forge/ui-kit/hooks/use-product-context/
- `function useProductContext(): ProductContext | undefined;`. The hook returns **undefined while the context loads**, so use optional chaining.
- Doc example (verbatim):
```jsx
import React from "react";
import ForgeReconciler, {
  Code,
  Heading,
  Text,
  useProductContext,
} from "@forge/react";
const App = () => {
  const context = useProductContext();
  return (
    <>
      <Heading as="h3">Product context</Heading>
      <Text>
        Module key from context:
        <Code>{context?.moduleKey}</Code>
      </Text>
    </>
  );
};
ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
```
- For an issue panel: `const issueKey = context?.extension?.issue?.key;` (field names come from the issue panel extension-data table above). Custom UI uses `await view.getContext()` from `@forge/bridge`. For custom fields, `context?.extension.fieldValue`.
- Resolver (https://developer.atlassian.com/platform/forge/runtime-reference/forge-resolver/):
```js
resolver.define("exampleFunctionKey", ({ payload, context }) => {
  return { example: `Hello, ${payload.name}!` };
});
export const handler = resolver.getDefinitions();
```
  Frontend: `import { invoke } from '@forge/bridge'; invoke('getText', {...})`. **[INFERENCE]** On the backend the same issue data is under `context.extension.issue.key`, but don't trust a key sent from the client. Re-read it from `context`.

## 2. Dashboard page: jira:globalPage / projectPage / dashboardGadget + UI Kit components

### jira:globalPage
URL: https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-global-page/
```yaml
modules:
  jira:globalPage:
    - key: hello-world-global-page
      resource: main
      resolver:
        function: resolver
      render: native
      title: Hello World!
```
- Keys: `key`, `resource`, `render`, `resolver`, `title` (req), `layout` (`native` default | `basic` | `blank`), `pages` (sidebar subpages: `title`, `route` req, `icon`, `displayConditions`) **or** `sections` (`header`, `pages`), but not both. Also `displayConditions` and `unlicensedAccess` (`unlicensed`, `anonymous`). Extension context: `type`, `location`.
- `jira:projectPage` (https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-project-page/) "adds the app in the horizontal tab navigation in Jira". In JSM it shows in the left nav.
- `jira:dashboardGadget` (https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-dashboard-gadget/):
```yaml
modules:
  jira:dashboardGadget:
    - key: hello-world-gadget
      title: Hello world!
      description: A hello world dashboard gadget.
      thumbnail: https://developer.atlassian.com/platform/forge/images/icons/issue-panel-icon.svg
      resource: main # the resource used to view our dashboardGadget
      resolver:
        function: resolver
      edit:
        resource: main # the same resource, used to edit our dashboardGadget configuration
```
- **Recommendation:** use `jira:globalPage` for the "Agreement dashboard" (app-wide). Add a `jira:dashboardGadget` only if users need it on a Jira dashboard.

### UI Kit component inventory (`@forge/react`, "version 10 or higher")
URL: https://developer.atlassian.com/platform/forge/ui-kit/components/
- Action: Button, ButtonGroup, Link
- Content: AdfRenderer, Code, CodeBlock, Comment, CommentEditor (Preview), **DynamicTable**, Image, Icon, AtlassianIcon/Tile (Preview), User, UserGroup, Frame
- Feedback: **Badge**, EmptyState, **Lozenge**, ProgressBar, ProgressTracker, **SectionMessage**, Spinner, Tag, TagGroup, Tooltip
- Primitives: **Box, Inline, Stack, xcss**, Bleed (Preview), Pressable (Preview)
- Navigation: Breadcrumbs (Preview), Pagination (Preview), Router (Preview), **Tabs**
- Overlays: Modal, Popup (Preview)
- Inputs: Checkbox(Group), DatePicker, Form, Radio(Group), Range, **Select**, **Textfield**, TextArea, Toggle, UserPicker, Calendar/TimePicker/InlineEdit/ChromelessEditor (Preview), FilePicker / FileCard (EAP)
- Typography: **Heading**, **Text**, List (Preview)
- **Charts: BarChart, DonutChart, HorizontalBarChart, StackBarChart, HorizontalStackBarChart, LineChart, PieChart**
- Import names verified on each component page: `import { Textfield } from "@forge/react";`, `import { DynamicTable } from "@forge/react";`, `import { Tabs, TabList, Tab, TabPanel } from "@forge/react";`, `import { xcss } from "@forge/react";`, `import { DonutChart } from '@forge/react';`.
- BarChart (https://developer.atlassian.com/platform/forge/ui-kit/components/bar-chart/): `import { BarChart } from '@forge/react';` `<BarChart data={arrayData} xAccessor={0} yAccessor={1} colorAccessor={2} />`. Props: `data` (unknown[], arrays or objects, req), `xAccessor` / `yAccessor` (number|string, req), `colorAccessor`, `colorPalette`, `title`, `subtitle`, `height` (default 400), `width`, `hideMenu`, `showBorder`.

## 3. Product event triggers
URLs: https://developer.atlassian.com/platform/forge/manifest-reference/modules/trigger/ (updated Oct 9, 2026), https://developer.atlassian.com/platform/forge/events-reference/jira/ (updated Nov 13, 2026)
```yaml
modules:
  trigger:
    - key: issue-updated-trigger-with-ignore-self-and-expression
      function: main
      events:
        - avi:jira:updated:issue
      filter:
        appIsLicensed: true
        ignoreSelf: true
        expression: event.issue.fields?.issueType.name == 'Bug'
        onError: RECEIVE_AND_LOG
  function:
    - key: main
      handler: index.run
```
- Trigger keys: `key`, `function` (or `endpoint` for Forge Remote), `events` (req), `filter`, and `payload.include.propertyPaths` (entity properties, for example `issue.properties['key'].field`).
- `filter` needs at least one of `appIsLicensed`, `ignoreSelf`, `expression` (a Jira expression on `event`). `onError` can be `IGNORE_AND_LOG` (default), `IGNORE`, `RECEIVE_AND_LOG` or `RECEIVE`.
- **Delivery delay:** "Events for trigger modules may take up to 3 minutes to reach your app".
- Handler signature: `export async function myTriggerFunction(event, context)`. `context` has `principal`, `installContext`, `workspaceId`, `license`, `installation`.
- Issue events: `avi:jira:created:issue`, `avi:jira:updated:issue`, `avi:jira:deleted:issue`, `avi:jira:assigned:issue`, `avi:jira:viewed:issue`, `avi:jira:mentioned:issue`. Comments: `avi:jira:commented:issue`, `avi:jira:mentioned:comment`, `avi:jira:deleted:comment`. Attachments: `avi:jira:created:attachment`, `avi:jira:deleted:attachment`. Links: `avi:jira:created:issuelink`, `avi:jira:deleted:issuelink`. Fields: `avi:jira:created|updated|trashed|restored|deleted:field`. All issue events need scope `read:jira-work`.
- Workflow transitions arrive as `avi:jira:updated:issue`, or `created` for the initial transition. "An 'issue updated' event will also be sent" when an issue is assigned.
- Payload fields for created, updated and assigned: `eventType`, `selfGenerated`, `issue`, `atlassianId?`, `associatedUsers?`, `customFields?`, `customFieldsStatus?` (`INCLUDED` | `OMITTED`, custom fields included only if ≤25 KB), and `skippedCustomFieldIds?`. Created also has `clonedFrom?`. Updated also has `changelog`, `associatedStatuses?` and `jiraEventTypeName?` (e.g. `issue_resolved`). All events have `timestamp` (epoch ms).
- Type reference (verbatim from the page's embedded type defs):
```ts
interface Issue {
    id: string;
    key: string;
    fields: {
      summary?: string;
      issuetype?: any;
      creator?: any;
      created?: string;
      project?: any;
      reporter?: User;
      assignee?: User | null;
      updated?: string;
      status?: any;
      priority?: {
        id: string;
        name: string;
      };
      parent?: Parent;
    };
  }
interface Changelog {
    items: Change[];
  }
  interface Change {
    field: string;
    fieldId: string;
    from: string | null;
    fromString: string | null;
    to: string | null;
    toString: string | null;
  }
```
- For assigned events, changelog `from` and `to` are the assignee accountIds (null when unassigned). For status changes, `fromString` and `toString` hold the status names.

## 4. Jira REST from Forge (`@forge/api`)
URL: https://developer.atlassian.com/platform/forge/apis-reference/fetch-api-product.requestjira/
```js
import api, { route } from '@forge/api';
const result = await api
    .asApp()
    .requestJira(
      path[, options]
    );
```
- `api.asApp()` calls as the app user. `api.asUser()` calls as the current user and is "only available in modules that support the UI kit", so it doesn't work in triggers or consumers. `api.asUser(accountId)` needs offline impersonation scopes (`allowImpersonation: true`).
- Paths must use the `route` template tag:
  ```js
  route`/rest/api/3/issue/${issueKey}?fields=${fieldsToDisplay}`;
  ```
- The default option is `{ 'content-type': 'application/json' }`. Doc POST example:
```js
api.[asApp() | asUser(accountId?)]
    .requestJira(route`/rest/api/3/issue/${issueKey}/watchers`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "Accept": "application/json"
        },
        body: JSON.stringify(`${accountId}`)
    });
```
- Requests made with `requestJira`/`requestConfluence` are exempt from the per-invocation egress cap.

### Endpoints (from Jira v3 OpenAPI spec; scopes = classic "Current")
| Operation | Method/path | Classic scope | Notes |
|---|---|---|---|
| Get attachment content | `GET /rest/api/3/attachment/content/{id}` (`redirect` query param) | `read:jira-work` | Responses 200/206/**303**. **[INFERENCE]** Pass `?redirect=false` to get bytes directly instead of a 303 to the media URL. Read with `await res.arrayBuffer()`. |
| Add attachment | `POST /rest/api/3/issue/{issueIdOrKey}/attachments` | `write:jira-work` | "The request must have a `X-Atlassian-Token: no-check` header"; multipart part name "must be `file`". Response 413 if too large. |
| Add comment | `POST /rest/api/3/issue/{issueIdOrKey}/comment` | `write:jira-work` | Body example: `{"body": {"content": [{"content": [{"text": "...", "type": "text"}], "type": "paragraph"}], "type": "doc", "version": 1}, "visibility": {...}}` |
| Get transitions | `GET /rest/api/3/issue/{issueIdOrKey}/transitions` (`expand=transitions.fields`, `transitionId`, `includeUnavailableTransitions`) | `read:jira-work` | Empty list if the caller lacks *Transition issues*. |
| Transition | `POST /rest/api/3/issue/{issueIdOrKey}/transitions` | `write:jira-work` | Body `{"transition": {"id": "5"}, "fields": {...}, "update": {...}}` → 204 |
| Create issue / subtask | `POST /rest/api/3/issue` | `write:jira-work` | Subtask: `issuetype` must be a subtask type and `parent` = `{key}`. `description` and textarea custom fields take ADF. Single-line text fields take strings. |
| Edit issue | `PUT /rest/api/3/issue/{issueIdOrKey}` | `write:jira-work` | `{"fields": {"customfield_10010": 1, ...}}`. Transitions are ignored here. |
| Issue link | `POST /rest/api/3/issueLink` | `write:jira-work` | `{"inwardIssue": {"key": "HSP-1"}, "outwardIssue": {"key": "MKY-1"}, "type": {"name": "Duplicate"}}` → 201, empty body |
| Remote link | `POST /rest/api/3/issue/{issueIdOrKey}/remotelink` | `write:jira-work` | `{"globalId": "...", "application": {...}, "relationship": "causes", "object": {"url": "...", "title": "...", "summary": "...", "icon": {...}, "status": {...}}}`. Upserts by `globalId`. |

### Attachment upload in Forge
- The docs don't give a Forge-specific example. Community threads report trouble with the `form-data` npm package and streams in Forge, with no official fix.
- **[INFERENCE]** On `nodejs24.x`, which is "a standard Node.js 24 environment", use the global `FormData` and `Blob`. Don't set `Content-Type` yourself, so the boundary is generated:
```js
const form = new FormData();
form.append('file', new Blob([buffer], { type: mime }), filename);
await api.asApp().requestJira(route`/rest/api/3/issue/${key}/attachments`, {
  method: 'POST',
  headers: { 'X-Atlassian-Token': 'no-check', Accept: 'application/json' },
  body: form,
});
```
  Test this early. The default `content-type: application/json` header must not be forced.
- Limits: function payload is 5 MB, front-end invoke request is 500 KB, memory is 512 MB by default (1,024 MB max), and `/tmp` is 512 MB.

### ADF tables / media in comments
- Table node (https://developer.atlassian.com/cloud/jira/platform/apis/document/nodes/table/): `{"type":"table","attrs":{"isNumberColumnEnabled":false,"layout":"center","width":900,"displayMode":"default"},"content":[{"type":"tableRow","content":[{"type":"tableCell","attrs":{},"content":[{"type":"paragraph","content":[{"type":"text","text":"..."}]}]}]}]}`. Header cells use `tableHeader`. Tables are "only supported on web and desktop".
- `media` / `mediaSingle` (https://developer.atlassian.com/cloud/jira/platform/apis/document/nodes/media/) need `attrs.id` = **Media Services ID** + `collection` + `type: "file"`. This is not the Jira attachment id. **[INFERENCE]** Embedding an uploaded attachment inline is unreliable from REST. Instead, attach the file and put a link (text with `link` mark, or `inlineCard {url}`) to `https://<site>/rest/api/3/attachment/content/{id}`, or just tell users it's in the attachments.

### Custom fields: `jira:customField`
URL: https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-custom-field/ (updated Nov 27, 2026)
```yaml
modules:
  jira:customField:
    - key: story-points-field
      name: Story Points
      description: Track story points for agile development
      type: number
      view:
        resource: story-points-view
      edit:
        resource: story-points-edit
    - key: contact-info-field
      name: Contact Information
      description: Structured contact information with name, email, and phone
      type: object
      schema:
        type: object
        properties:
          fullName:
            type: string
            maxLength: 100
          ...
        required: ["fullName", "email"]
        additionalProperties: false
      view:
        resource: contact-info-view
        render: native
        formatter:
          expression: "value != null ? `${value.fullName} (${value.email})` + (value.phone ? ` - ${value.phone}` : '') : 'No contact information'"
          export: true
        experience:
          - "issue-view"
          - "portal-view"
```
- `type`: `string | number | user | group | datetime | date | object`. With `object`, you "must include view.formatter.expression" or the field isn't JQL-searchable. `collection: none|list`. `readOnly: true` blocks UI and Edit-issue edits, and the value must then be set via the app field API. Other keys: `view.experience` (`issue-view`, `portal-view`), `edit.experience` (`issue-view`, `issue-create`, `issue-transition`, `portal-request`, `issue-bulk-edit`, `list-view`), `edit.validation.expression/errorMessage`, `searchSuggestions`, and `view.value.function` (computed value).
- Lifecycle: "A locked instance of each custom field defined in the manifest is created upon deployment. For the field to be visible on issues, a Jira admin must first add it to screens." The field type id is `ari:cloud:ecosystem::extension/{app-id}/{environment-id}/static/{module-key}`. Find the `customfield_XXXXX` id via `GET /rest/api/3/field` by matching `schema.custom`.
- Setting values as the owning app:
  - `PUT /rest/api/3/app/field/{fieldIdOrKey}/value` (query `generateChangelog`, `generateAppEvents`). Body `{"updates": [{"issueIds": [10010], "value": "new value"}]}` → 204.
  - `POST /rest/api/3/app/field/value`. Body `{"updates": [{"customField": "customfield_10010", "issueIds": [10010, 10011], "value": "new value"}, ...]}`.
  - "Only the app that owns the custom field ... can update its values". Scope `write:app-data:jira` is "100% optional now ... we will eventually make it mandatory". Add it.
  - This path skips validation expressions ("not when the app updates the value directly").
  - Takes numeric **issue IDs**, not keys.
- Non-read-only fields can also be set through `PUT /rest/api/3/issue/{key}` with `fields.customfield_XXXXX`.

## 5. Workflow statuses from an app
- `POST /rest/api/3/statuses` (bulk create). Body `{"scope": {"project": {"id": "1"}, "type": "PROJECT"}, "statuses": [{"description": "The issue is resolved", "name": "Finished", "statusCategory": "DONE"}]}`. Scope `manage:jira-configuration`. Needs *Administer projects* or *Administer Jira*. Also `GET /rest/api/3/statuses/search`.
- `POST /rest/api/3/workflows/create` and `/workflows/update` (plus `/validation` variants), and `/rest/api/3/workflowscheme/*` to assign to projects. All need `manage:jira-configuration`. Updates need `statusMappings` to migrate existing issues.
- **Feasibility:** Creating statuses through the API is feasible. Editing a live project's workflow and scheme is complex and risky: status migrations, team-managed vs company-managed projects, and admin permission for the calling identity. **[INFERENCE]** Recommend: check that the required statuses exist (`statuses/search`), show a setup checklist in an admin page, and let a Jira admin add them to the workflow. At most, offer an optional "create missing statuses" button run with `asUser()` by an admin. Transition by looking up transitions whose `to.name` matches, not hard-coded IDs.

## 6. JSM
- Create request type: `POST /rest/servicedeskapi/servicedesk/{serviceDeskId}/requesttype`. Body `{"description": "Get IT Help", "helpText": "...", "issueTypeId": "12345", "name": "Get IT Help"}`. Needs the "Service desk's administrator" permission. Spec security lists only granular scopes `read:requesttype:jira-service-management` and `write:requesttype:jira-service-management`.
  - Defaults: no request type group, so it is **not visible on the portal** until an admin adds a group. Field mapping uses the issue type's required fields.
  - For next-gen (team-managed) projects you create an Issue Type instead.
- Find the service desk: `GET /rest/servicedeskapi/servicedesk` (scope `read:servicedesk-request`).
- Create a request: `POST /rest/servicedeskapi/request` with `{"serviceDeskId":"10","requestTypeId":"25","requestFieldValues":{"summary":"...","description":"..."}}` (scope `write:servicedesk-request`).
- Forge JSM modules exist: `jiraServiceManagement:portalRequestDetail`, plus portalRequestDetailPanel, portalRequestViewAction, portalRequestCreatePropertyPanel, portalHeader/Footer/Subheader, portalProfilePanel, portalUserMenuAction, queuePage, organizationPanel, assetsImportType, uiModifications. portalRequestDetail keys: `key`, `resource`, `render`, `resolver`, `viewportSize`, `title` (req), `unlicensedAccess` (`unlicensed`, `customer`), `displayConditions`.
- JSM events (https://developer.atlassian.com/platform/forge/events-reference/jira-service-management/) cover only request types (`avi:jsm-entity:created|updated|deleted:request-type`), request-type groups and service desks. **There is no "request created" event.** **[INFERENCE]** Use `avi:jira:created:issue` with a `filter.expression` on project or issue type, or check the request type custom field in the handler.
- Recommendation: have the admin create the "Evaluation referral" request type at setup. The app can call the REST endpoint as an admin user, but it would still need portal group configuration.

## 7. Confluence from a Jira app
- A Jira-only app can't simply call Confluence. You need **multiple-app compatibility** (https://developer.atlassian.com/platform/forge/app-compatibility/):
```yaml
app:
  id: '<app id>'
  compatibility:
    confluence:
      required: true
    jira:
      required: false
```
  For our case, put `jira: required: true` and `confluence: required: false`.
  - "Only Confluence and Jira Atlassian apps are supported." Single site only.
  - The app must be installed into the required product first, then connected or installed in the optional one.
  - Paid Marketplace listings only; free listings aren't supported.
  - Storage is tied to the required product.
  - Without the Confluence install, `requestConfluence` calls fail with 401.
- Global Apps are EAP only.
- API: `api.asApp().requestConfluence(route\`/wiki/api/v2/pages\`, {...})`.
- `POST /wiki/api/v2/pages` (server base `https://{domain}/wiki/api/v2`). Scope **`write:page:confluence`**, the only scope listed for v2 create. Classic `write:confluence-content` "Permits the creation of pages, blogs, comments" but doesn't apply to v2 endpoints, which use granular scopes. Also needs `read:space:confluence` for `GET /wiki/api/v2/spaces?keys=KEY` to look up `spaceId`.
  Body schema: `spaceId` (required), `status` (`current`|`draft`), `title` (required unless draft), `parentId`, `subtype` (`live`), and `body` = `{"representation": "storage"|"atlas_doc_format"|"wiki", "value": "<string>"}` (or nested `{storage:{...}}`). Query params: `embedded`, `private`, `root-level`. Example:
  ```json
  {"spaceId":"123456","status":"current","title":"Review DEV-1","body":{"representation":"storage","value":"<h1>Summary</h1><table><tbody><tr><th>Item</th><th>Result</th></tr></tbody></table>"}}
  ```
- Fallback without Confluence: put the report in a Jira comment or attachment, plus a remote link (section 4) to any external doc.

## 8. Storage: KVS vs Forge SQL

### `@forge/kvs`
URLs: https://developer.atlassian.com/platform/forge/runtime-reference/storage-api-basic/, .../storage-reference/kvs-api/, .../kvs-api-query/, https://developer.atlassian.com/platform/forge/limits-kvs-ce/
```js
import { kvs, WhereConditions } from '@forge/kvs';
await kvs.set('foo', 'bar');
await kvs.get('foo');
await kvs.query()
  .where('key', WhereConditions.beginsWith('fo'))
  .getMany();
```
- Requires scope `storage:app`. Use `beginsWith`, not the legacy `startsWith`. Other APIs: `kvs.delete`, `kvs.setSecret`/`getSecret`, transactions, batch ops, custom entities (`kvs.entity()`, needs `app.storage.entities` with indexes).
- `set` options: `ttl` ({unit, value}, max 1 year), `keyPolicy` (`OVERRIDE` | `FAIL_IF_EXISTS`), `returnValue`, `returnMetadataFields`.
- Query `limit` defaults to 10, max 100. Cursors must not be persisted. `query` is eventually consistent. `get` is strongly consistent.
- Limits:
  - Key ≤500 chars, regex `/^(?!\s+$)[a-zA-Z0-9:._\s-#]+$/`.
  - Value ≤240 KiB. Object depth 31.
  - 1000 RPS. 4000 read and 4000 write "10KB request per min", with sizes rounded up to 10 KB.
  - Transactions: ≤25 ops, 4 MB.
- **No aggregation.** You'd have to scan everything or keep counter keys.

### Forge SQL (`@forge/sql`)
URLs: https://developer.atlassian.com/platform/forge/storage-reference/sql/, .../sql-api/, .../sql-api-schema/, https://developer.atlassian.com/platform/forge/manifest-reference/modules/sql/
```yaml
modules:
  sql:
    - key: main
      engine: mysql
```
- Adding the module to an existing app forces a **major version upgrade**, which admins must consent to.
- MySQL-compatible (TiDB). Restrictions:
  - No foreign keys.
  - One statement per query.
  - A query policy rejects some syntax with `SQL_POLICY_VIOLATION`.
  - Avoid `AUTO_INCREMENT`. Use `AUTO_RANDOM` or `BINARY(16)` UUIDs.
- DML:
```js
import sql from '@forge/sql';
const results = await sql
                  .prepare<City>(`SELECT * FROM cities WHERE name = ?`)
                  .bindParams('New York')
                  .execute();
console.log(results.rows[0].country); // USA
```
  `sql.executeRaw(query)` takes no params. Results are JSON, so dates come back as strings.
- Migrations:
```js
import { migrationRunner } from '@forge/sql';
const createDBobjects = migrationRunner
  .enqueue('v001_create_users_table', CREATE_USERS_TABLE)
  .enqueue('v002_create_books_table', CREATE_BOOKS_TABLE)
// later: await migrationRunner.run();  migrationRunner.list()
```
  Recommended orchestration (verbatim manifest):
```yaml
modules:
  consumer:
    - key: schema-migration-consumer
      queue: schema-migration-queue
      function: runMigration
  trigger:
    - key: app-installed-trigger
      function: enqueueMigration
      events:
        - avi:forge:installed:app
        - avi:forge:upgraded:app
  function:
    - key: runMigration
      handler: index.runMigration
      timeoutSeconds: 900
    - key: enqueueMigration
      handler: index.enqueueMigration
```
  Caveats:
  - "`avi:forge:upgraded:app` is sent only when the app is upgraded to a new major version". New DDL in minor releases needs a scheduledTrigger, e.g. `interval: hour`.
  - Use idempotent DDL (`CREATE TABLE IF NOT EXISTS`).
  - Have only one `migrationRunner` invocation.
- Limits per install:
  - Storage: 1 GiB prod, 256 MiB staging, 128 MiB dev.
  - 200 tables, 150 DML RPS, 25 DDL per minute, 6 MiB per row.
  - Per query: 16 MiB memory, 1 MiB request, 4 MiB response.
  - Connection timeouts: SELECT 5 s, INSERT/UPDATE/DELETE 10 s, DDL 20 s.
  - 62.5 s of query time per minute.
- **Recommendation:** Use **Forge SQL** for review records and dashboard aggregates (`GROUP BY`, `COUNT`/`AVG` over reviewer pairs, agreement rates). Use KVS only for small config and secrets (`kvs.setSecret`). The cost is a major-version bump plus migration plumbing on first install. If that's unacceptable for v1, KVS with pre-computed aggregate keys works but scales poorly.

## 9. Egress, secrets, timeouts, async jobs

### External fetch
- Use `import { fetch } from '@forge/api';` (https://developer.atlassian.com/platform/forge/runtime-reference/fetch-api.basic/). Domains must be declared or the call is rejected.
- Manifest, direct listing (https://developer.atlassian.com/platform/forge/manifest-reference/permissions/):
```yaml
permissions:
  external:
    fetch:
      backend:
        - "*.example-dev.com"
```
  A wildcard "does not include the parent domain". Add the parent domain as a separate entry.
- Via `remotes` (lets you declare data-residency purpose):
```yaml
permissions:
  external:
    fetch:
      backend:
        - remote: remote-backend
remotes:
  - key: remote-backend
    baseUrl: "https://example-dev.io"
    operations:
      - fetch
```
- `remotes` (https://developer.atlassian.com/platform/forge/manifest-reference/remotes/):
  - `key` is ≤23 chars.
  - `baseUrl` can be a string or `{default, US, EU}`.
  - `operations` is any of `storage`, `compute` (required for `invokeRemote`), `fetch`, `other`. With no `operations`, Forge assumes end-user data is stored remotely.
  - `storage.inScopeEUD`.
  - `auth.appUserToken` / `auth.appSystemToken` need scopes `read:app-user-token` / `read:app-system-token`.
- `endpoint` (https://developer.atlassian.com/platform/forge/manifest-reference/endpoint/) has `key`, `remote`, `route.path` and `auth`. It's used for Forge Remote resolvers (`resolver: { endpoint: ... }`) and trigger `endpoint:`. A plain `fetch` to our own HTTPS service only needs `permissions.external.fetch.backend`, optionally plus a `remotes` entry. `endpoint`/Forge Remote is only needed if the external service should receive Forge Invocation Tokens.
- External egress can make the app ineligible for "Runs on Atlassian".

### Secrets
URL: https://developer.atlassian.com/platform/forge/environments-and-versions/
```
forge variables set --encrypt MY_KEY
printenv MY_VALUE | forge variables set --encrypt --read-secret-value MY_KEY
forge variables set --environment production --encrypt MY_KEY
```
- Read in code with `process.env.MY_KEY`. Redeploy after changes. For `forge tunnel`, use `export FORGE_USER_VAR_MY_KEY=...`.
- Limits per environment: 50 plain, 10 encrypted, 3 KB value, 128-char key.
- `kvs.setSecret` also works for per-install secrets.

### Timeouts (https://developer.atlassian.com/platform/forge/limits-invocation/)
- Normal functions (resolvers, UI, product-event triggers): **25 s**.
- Web trigger and action modules: 55 s.
- **Async consumer and scheduled trigger: default 55 s, up to 900 s via `timeoutSeconds`.**
- A single outbound request in an async consumer times out at 180 s.
- Egress: 100 requests per runtime-minute per invocation.
- Memory: 512 MB default, 1,024 MB max.
- Payload: 5 MB.
- Rate limits: 1,200 invocations per user per minute; 7,000 per minute or 300 per second per install.

### Async events (`@forge/events` v2)
URL: https://developer.atlassian.com/platform/forge/runtime-reference/async-events-api/
```js
import { Queue } from '@forge/events';
const queue = new Queue({ key: 'queue-name' });
await queue.push({ body: { hello: 'world' } });
```
```yaml
modules:
  consumer:
    - key: queue-consumer
      # Name of the queue for which this consumer will be invoked
      queue: queue-name
      # Function that processes each queued event
      function: consumer-function
  function:
    - key: consumer-function
      handler: consumer.handler
      timeoutSeconds: 600
```
```js
export async function handler(event, context) { const data = event.body; }
```
- v2 requires the `{ body }` wrapper, and the consumer uses `function:`, not `resolver:` as in v1.
- `delayInSeconds` up to 15 minutes. `concurrency: { key, limit }`.
- Job tracking: `queue.getJob(jobId).getStats()` and `.cancel()`.
- Limits: 50 events per push, 500 events per minute, 200 KB per push, 100 KB per event for long-running consumers (>55 s timeout), cyclic invocation limit 1000.
- At-least-once delivery, 24 h retention (up to 96 h). Retries use exponential backoff and expose `event.retryContext`.
- **Pattern for long jobs:** product trigger (25 s) → `queue.push({body:{issueKey}})` → consumer (`timeoutSeconds: 900`) calls the external service. Design consumers to be idempotent because delivery is at-least-once.

## 10. Scopes checklist
From the Jira scopes page (https://developer.atlassian.com/cloud/jira/platform/scopes-for-oauth-2-3LO-and-forge-apps/), the Forge scopes page and the spec security blocks:
```yaml
permissions:
  scopes:
    - read:jira-work            # issues, attachments download, transitions GET, issue events
    - write:jira-work           # create/edit issues, comments, attachments, transitions, links, remote links
    - read:jira-user            # user profiles (assignee display names); user events
    - manage:jira-configuration # GET /field, statuses/workflows API, JSM request-type events (classic)
    - write:app-data:jira       # app field value API (optional now, future-mandatory)
    - storage:app               # @forge/kvs (and recommended generally)
    - read:requesttype:jira-service-management   # JSM create request type (granular only)
    - write:requesttype:jira-service-management
    - read:servicedesk-request  # GET servicedesk list
    - write:servicedesk-request # POST /rest/servicedeskapi/request (if needed)
    - write:page:confluence     # only with multi-app compatibility (Confluence optional)
    - read:space:confluence
  external:
    fetch:
      backend:
        - "https://<our-service-host>"
```
- `manage:jira-configuration` means "Take Jira administration actions (for example, create projects and custom fields, view workflows, and manage issue link types)". `manage:jira-project` covers project settings.
- Changing scopes needs a new major version, and admins must re-consent.
- **[INFERENCE]** What `asApp()` can do depends on the app user's Jira permissions on the site. Admin-level calls (statuses, request types) may 403 under `asApp()`. Run them via `asUser()` from an admin page.

# Part 3 — Teamwork Graph, distribution, CLI

All quotes below come from pages fetched today. Where a page says nothing on a point, the notes say so and do not fill the gap.

---

## 1. Teamwork Graph (TWG)

There are two separate integration paths ("There are two main ways to integrate with Teamwork Graph"):
- the API reads the graph
- connectors write to it.

Source: https://developer.atlassian.com/platform/teamwork-graph/ways-to-integrate/

### 1a. Writing into TWG: `graph:connector` module + `@forge/teamwork-graph` Connector SDK

Doc: https://developer.atlassian.com/platform/forge/manifest-reference/modules/teamwork-graph-connector/ (last updated Apr 14, 2026)

- Install the SDK: `npm i @forge/teamwork-graph`
- Release status: today's module page shows no EAP or Preview banner. An older search snippet and a community post said "available through Forge's Early Access Program (EAP)", but the current page no longer says this. I did not confirm GA explicitly. The Forge nav still lists "Teamwork Graph connector" with no phase tag.
- Restriction: "Currently, Teamwork Graph connectors are only available for apps installed into Jira." (https://developer.atlassian.com/platform/teamwork-graph/limitations-and-considerations/)
- Required scopes (verbatim):

```yaml
permissions:
  scopes:
    - write:object:jira
    - read:object:jira
    - delete:object:jira
```

- Minimal manifest. This is the doc's example "Connector with no end-user OAuth or configuration properties", verbatim:

```yaml
permissions:
  scopes:
    - write:object:jira
    - read:object:jira
    - delete:object:jira
  external:
    fetch:
      backend:
        - "https://www.remote-service.com"
graph:connector:
  - key: example-connector
    name: Example Connector
    capabilities:
      replicatesPermissions: false
      syncFidelity: append
      supportsIncrementalSync: false
    icons: 
     light: https://static.example-hello-world.com/favicon-light.ico
     dark: https://static.example-hello-world.com/favicon-dark.ico
    objectTypes:
      - atlassian:document
      - atlassian:feature-flag
    datasource:
        onConnectionChange:
          function: onConnectionChangeFn 
function:
  - key: onConnectionChangeFn
    handler: index.onConnectionChange
```

  The `external.fetch` block is only there because that example calls a remote service. A connector whose data stays inside Atlassian does not need it. The doc says: "This scenario represents an app that operates entirely within Atlassian boundaries, with all data residing on the same site as the app installation."

- Without end-user OAuth, permissions must be workspace-wide: "the object permissions will need to be scoped to the Atlassian Workspace (e.g ATLASSIAN_WORKSPACE permission)".
- Activation needs an admin. "Admins must configure the connector before it can start providing data … Apps > Site > Connected apps … Connections tab … click the Connect button". Then `onConnectionChange` fires with `action: CREATED` and a `connectionId`. That `connectionId` is required by `graph.setObjects`.
- `validateConnection` is "required, only if the connector requires the admin to provide additional configuration". Otherwise omit it.
- Pushing objects. From the tutorial (https://developer.atlassian.com/platform/forge/build-a-teamwork-graph-connector/), verbatim:

```ts
import { graph } from '@forge/teamwork-graph';
const setObjectsResponse: BulkObjectResponse = await graph.setObjects({
    objects: documents as any,
    connectionId: connectionId
});
```

  The document object shape used there:

```ts
{ schemaVersion: '1.0', id, updateSequenceNumber: 1, displayName, url, createdAt, lastUpdatedAt,
  permissions: [{ accessControls: [{ principals: [{ type: 'EVERYONE' }] }] }],
  associations: { set: [{ associationType: 'issueIdOrKeys', values: ['Test'] }] },
  'atlassian:document': { type: { category, mimeType }, content: { mimeType, text } } }
```

- Linking an object to a Jira issue. From https://developer.atlassian.com/platform/teamwork-graph/create-relationships/:
  - `associations: { set: { associationType: "issueIdOrKeys", values: ["ABC-123"] } }`
  - "The maximum number of associations for an object is 500."
  - The supported-pairs table includes **Document → `issueIdOrKeys` → "Jira work item associated with a document"**.
  - Linking objects that already exist uses `setRelationships` / `deleteRelationship`.
  - The associations table has no Document → Confluence page association.
- Tutorial prerequisite: "An Atlassian site with Jira … set one up at http://go.atlassian.com/cloud-dev". This means a **developer site works** for connectors.
- Best practices (https://developer.atlassian.com/platform/teamwork-graph/connector-requirements-and-best-practices/):
  - "Third-party connectors must declare capabilities and maintain connector documentation"
  - Link those docs from the Marketplace listing.
  - The page has no rule that blocks distribution.

### 1b. Reading TWG: Teamwork Graph API (GraphQL over Cypher), **Preview**

Docs:
- https://developer.atlassian.com/platform/teamwork-graph/call-the-teamwork-graph-api/
- https://developer.atlassian.com/platform/teamwork-graph/scopes/
- https://developer.atlassian.com/platform/teamwork-graph/curated-queries/

Status and limits:
- Phase, verbatim: "The Teamwork Graph API is available through Forge's Preview release phase." Breaking changes get "a minimum 1-month deprecation notice".
- Preview features are "available to all users … can be enabled on production environments" (https://developer.atlassian.com/platform/forge/whats-coming/). Preview therefore does not block production deployment or sharing.
- "Raw cypherQuery is unavailable to new apps." New apps must use **curated queries** (typed GraphQL fields) or **persisted Cypher queries**. You register a persisted query in TWG Labs Query Builder at https://teamwork-graph.atlassian.com/query-builder. You "must be a contributor on that app". You then call it through `customQuery(queryKey:, queryParams:)`. Allow about 1 minute for a new query to propagate.
- From https://developer.atlassian.com/platform/teamwork-graph/limitations-and-considerations/:
  - "Currently, the Teamwork Graph API is only available for apps installed into Jira or Confluence."
  - "Installing apps with the Teamwork Graph scopes requires organization administrator permissions".
  - "We recommend building apps that call the Teamwork Graph API as "Runs on Atlassian" Forge apps." This is a recommendation, not a requirement.
  - Atlassian plans controls so that data from the API "is not egressed from the Atlassian platform".

Scopes:
- Pattern: `read:graph:<object>:<product>`, one scope per object type. All are read-only.
- The EAP-era product-wide scopes `read:graph:jira` and `read:graph:confluence` are being retired.
- Forge has a cap of 50 scopes.
- Examples: `read:graph:issue:jira` (JiraWorkItem), `read:graph:page:confluence` (ConfluencePage), `read:graph:user:atlassian`, `read:graph:issue-remote-link:jira`, `read:graph:project:jira`.
- "A missing scope doesn't produce an error … comes back successful and empty."

Calling the API, verbatim from the docs:

```js
// backend
import api from '@forge/api';
const response = await api.asUser().requestTeamworkGraph(`query { echo(myString: "Hello World!") }`);
// frontend
import { requestTeamworkGraph } from '@forge/bridge';
const { data } = await requestTeamworkGraph(`query { echo(myString: "Hello World!") }`);
```

Curated queries:
- Relevant fields include:
  - `jiraWorkItemGoals(id)`
  - `jiraWorkItemComments(id, since)`
  - `jiraWorkItemLinkedExternalDesigns` / `...ExternalDeployments` / `...ExternalPullRequests`
  - `confluencePageLinkedConfluencePages(id)`
  - `confluencePageContributors` / `confluencePageCreator` / `confluencePageOwners`
  - `jiraSpaceWorkItems(spaceAri)`
  - `atlassianUserAssignedJiraWorkItems(userId)`
  - `atlassianUserWorkQuery`
  - `atlassianUserRecentlyViewed`
- Ids are ARIs. The schema SDL is at `GET https://<site>.atlassian.net/gateway/api/graphql/twg/schema`.
- **There is no curated query for "work item → linked Confluence page" or "work item → linked external document".**

Relationship types:
- The API reference lists `jira-work-item-links-confluence-whiteboard`, `jira-work-item-links-external-remote-link`, `jira-work-item-links-jira-work-item-remote-link`, `jira-work-item-links-jira-work-item`, `jira-work-item-links-external-design` and similar.
- I found no `jira-work-item-links-confluence-page` and no `jira-work-item-links-external-document` relationship type.
- From https://developer.atlassian.com/platform/teamwork-graph/querying-ingested-data/: "Some associations, such as document-to-work-item, may not have a queryable relationship yet" (contact an Atlassian rep). That page also says connector object types Project, Space, Video and the Test types "can't be queried through the API".

### 1c. Simplest feasible integration for the Jira case app

**(a) Link the case's Jira issue, Confluence brief page and scoring "document"**

- Feasible as a write, using a `graph:connector` with `objectTypes: [atlassian:document]` and no auth and no form.
- A Jira org/site admin has to click **Connect** once in Admin → Apps → Connected apps → Connections. After that, `onConnectionChange(CREATED)` stores the `connectionId`.
- On every scoring, call `graph.setObjects({ connectionId, objects: [ { ...atlassian:document..., url: <case/score URL>, permissions: ATLASSIAN_WORKSPACE/EVERYONE, associations: { set: [{ associationType: 'issueIdOrKeys', values: ['CASE-123'] }] } } ] })`.
- This creates "Jira work item associated with a document".
- The Confluence brief page cannot be associated to the document object directly: there is no `atlassian:document`→Confluence page association type.
- Jira↔Confluence linking happens natively. If the brief page is linked or mentioned from the issue, TWG captures it. The app should create a Jira remote link to the page through the REST API.
- Caveat: a doc→work-item edge written this way may not be **queryable** back through the API yet (see 1b). It does surface in Search, Rovo Chat and Rovo Agents.

**(b) Read related objects**

- Feasible, with Preview status, using `requestTeamworkGraph` plus curated queries. For example:
  - `jiraWorkItemComments`, `jiraWorkItemGoals`, `jiraSpaceWorkItems`, `atlassianUserAssignedJiraWorkItems`
  - `confluencePageLinkedConfluencePages` / `confluencePageContributors` for the brief page
- Required scopes: `read:graph:issue:jira`, `read:graph:page:confluence`, `read:graph:user:atlassian`, plus one per traversed type.
- Reading work-item → Confluence page or work-item → own document needs a **persisted Cypher query**, and a matching relationship type may not exist. Check the SDL and relationship list on the target site first.
- An org admin must grant the scopes at install.

**Developer and demo sites**
- Connector tutorial: a dev site works.
- The API docs don't restrict site type. I found no statement excluding developer or demo sites.

**Distribution**
- I found no doc saying TWG modules or scopes block sharing.
- The API is Preview, which can be enabled in production.
- Installers need org-admin rights because of the TWG scopes.

---

## 2. Distribution

Doc: https://developer.atlassian.com/platform/forge/distribute-your-apps/ (last updated Oct 30, 2026)

Statuses:
- **Not sharing**: contributors only, installing through the CLI.
- **Sharing within organization**: only people in the app owner's orgs.
- **Sharing**: anyone with the link. Use this for judges.

"Start sharing your app" steps, verbatim:
1. "Using the Forge CLI, deploy your app to the production environment." (`forge deploy -e production`)
2. "In the developer console, choose the app you want to share."
3. "Select Distribution in the left menu, and under 'Distribution controls', select Edit."
4. "Select the Sharing within organization or Sharing option, fill in the app details, and select Save changes."
5. "Select which Atlassian apps you want your user to install your app onto." If you select both Jira and Confluence, the app installs only on sites that have both.
6. "Copy the installation link and send it to your user." The installer "must be the admin of that site".

Other points from the page:
- "fill in the app details" is the only form step mentioned. The page does not list privacy or data-security questions explicitly, so I could not verify the exact fields.
- "Apps that already have a license in the app manifest or have been submitted for listing on Marketplace can't be shared via installation link".
- `Generate new link` disables the old link. "This action can't be undone."
- Updates: deploy to production. Users update through Connected apps. Scope changes require admin re-approval.
- **Install-count limit**: the page states none.
- **Rovo modules, remotes, preview features**: the page states no restrictions for these. EAP features "can only be enabled on development environments" (https://developer.atlassian.com/platform/forge/whats-coming/). An app that depends on an **EAP** feature therefore can't work from a production share. Preview and GA features are fine.
- Installing on your own site without sharing: "install it directly using the Forge CLI without enabling sharing".

---

## 3. Forge CLI (reference pages last updated Nov 23–25, 2026)

Demo site:
- `forge site provision` provisions or shows your demo site. Only "one active demo site … Demo sites are active for 90 days". Sites are "enterprise editions of Jira, Confluence, Jira Service Management, and Rovo" with seeded data. Source: https://developer.atlassian.com/platform/forge/provision-a-demo-development-site/
- `forge install --demo-site` or `forge install -d`. "You can't combine --demo-site with --site."

`forge install` options (https://developer.atlassian.com/platform/forge/cli-reference/install/):
- `-e, --environment [environment]`
- `-s, --site [site]`
- `-p, --product [Atlassian app]` (Jira, Confluence, Compass, Bitbucket)
- `-d, --demo-site`
- `--upgrade [target]` (allowed values: all (default), code)
- `--confirm-scopes`
- `-l, --license [license]`
- `--major-version <majorVersion>`
- `--non-interactive`
- `--app-id-override <appId>`
- subcommand `list`

`forge deploy` options (https://developer.atlassian.com/platform/forge/cli-reference/deploy/):
- `-e, --environment [environment]`
- `-f, --no-verify`
- `-v, --major-version [version]`
- `-t, --tag <tag>`
- `--inspect`
- `--skip-rollout`
- `--approve <rule...>`
- `--non-interactive`

  Example: `forge deploy --approve MAJOR_VERSION_RULE` for a scope-change major bump.

`forge variables set` (https://developer.atlassian.com/platform/forge/cli-reference/variables-set/):
- Options: `--encrypt`, `--read-secret-value`, `-e, --environment [environment]`, `--non-interactive`
- Examples, verbatim:
  - `forge variables set --encrypt --environment production EXT_SERVICE_KEY` (prompts for the value)
  - `printenv MY_SECRET | forge variables set --encrypt --read-secret-value --environment production EXT_SERVICE_KEY`
- "Since Forge CLI 16, the value of an encrypted variable can't be passed as an argument".
- You must `forge deploy` again after setting a variable.

`forge lint` (https://developer.atlassian.com/platform/forge/cli-reference/lint/):
- `--fix`, `--approve <rule...>`, `-e`

`forge tunnel` (https://developer.atlassian.com/platform/forge/cli-reference/tunnel/):
- `-e`, `-d, --debug`, `-f,--debugFunctionHandlers <...>`, `-p,--debugStartingPort`, `-h,--debugHost`, `-n, --no-verify`, `--local-storage` (EAP; needs Docker)
- Runs against the development environment.

`forge logs` (https://developer.atlassian.com/platform/forge/cli-reference/logs/):
- `-e`, `-i, --invocation`, `-n, --limit`, `-s, --since` (e.g. 5m, 10h, 2d), `-g, --grouped`, `-f, --functionKey`, `-c, --containerKey`, `--serviceKey`

---

## 4. Codegeist 2026 (Devpost)

The official rules at https://codegeist2026.devpost.com/rules (and codegeist.devpost.com) returned **HTTP 403 to automated fetch**, so I could NOT read them verbatim. Everything below comes from secondary sources. **Verify it manually on the rules page.**

- Deadline: "December 22, 2026 at 12:00 PM PT". Source: Atlassian community post https://community.developer.atlassian.com/t/heads-up-developers-codegeist-2026-is-officially-open/103506
  - Judging runs Jan 5 – Feb 3, 2027 (per internshala).
  - Prize pool is $120K. Tracks: Software teams, Business teams, Specialized industries.
- Bonus awards are "$1,500 each for Best Rovo Agent, Best MCP App, Best Teamwork Graph Integration, and Best Marketplace Published App" (community post). There are 6 winners each (per internshala and reconscribe).
  - Devpost names (internshala): "Best Agents – Rovo/Assignable Agents" and "Best Apps with Teamwork Graph Integration".
- Bonus criteria, from a search summary of the rules page that I did not read directly:
  - **Agents**: a Forge app that includes the `rovo:agent` module, the `rovo:agentConnector` module, or reusable `rovo:skill` / `rovo:action` modules.
  - **TWG**: the app "connects data into the graph and/or consumes data from the Teamwork Graph API".
  - Each submission can reportedly claim one bonus.
- Requirements (secondary sources):
  - A Forge app integrating at least one of Jira, Confluence, JSM, Bitbucket, Teamwork Graph or Rovo.
  - An **installation link** for judges, plus testing instructions.
  - A public YouTube demo video under 5 minutes.
  - A text description.
  - New projects, or existing projects significantly updated or rebuilt on Forge during the period.
  - Judging is reportedly 5 criteria at 20% each: technical implementation, design, potential impact, originality, presentation (per reconscribe).
- Runs on Atlassian: no 2026 source I found mentions an RoA bonus. Codegeist 2025 had "Best Runs on Atlassian Apps".

---

## 5. Egress, remotes and Runs on Atlassian

- The Forge Remote page (https://developer.atlassian.com/platform/forge/remote/) and the Runtime egress page (https://developer.atlassian.com/platform/forge/runtime-egress-permissions/) both open with: "Using the capabilities discussed on this page may make your app ineligible for Runs on Atlassian." Check eligibility with the Forge CLI eligibility tool.
- RoA (https://developer.atlassian.com/platform/forge/runs-on-atlassian/):
  - "Your app must not egress data, with the exception of egress for analytics purposes".
  - The badge "is automatically applied to eligible apps on the Atlassian Marketplace".
- Effect on distribution: none stated. Remotes and egress affect only RoA eligibility, not sharing.
- Changing egress on a Marketplace app requires a new published version.
- The TWG API docs recommend RoA for apps that call the API.
