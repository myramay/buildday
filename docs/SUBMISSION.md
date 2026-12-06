# Constellate for Jira: Codegeist 2026 submission (Devpost form text)

> Everything shown in this submission uses **synthetic** data: pseudonymous children `SYN-0001` … `SYN-0008`, synthetic drawings and synthetic rating forms. There are no real people and no clinical records. Constellate produces a **draft score for clinician review**. The clinician always has the final say.

---

## Project name

**Constellate for Jira**

## Tagline

An assignable AI teammate that drafts explained scores for pediatric evaluation teams, so clinicians spend their time on the child, not the scoring sheet.

---

## Inspiration

As a kid, our founder waited about two years for neuropsychological testing at an independent clinic. Today the backlog is worse. Families of children who may have ADHD, a learning difference or another developmental concern routinely wait months to years for a pediatric neuropsychological evaluation. For autism evaluations alone, the wait "commonly exceeds a year" (Braddock et al., 2024).

Scoring is a known bottleneck in the research literature, too. A 2026 review of automated complex-figure scoring notes that "neuropsychological test administration and scoring are labor-intensive, and inter-rater reliability remains problematic" (Andersen et al., 2026). A 2024 Emory study traced the limited use of traditional complex-figure scoring in clinical research to "the extensive training and time burden needed to ensure scoring accuracy". A simplified scoring method cut scoring time by an average of 57% (Loring et al., 2024). Even trained raters agree well on total scores (reliability .85–.97), but on individual elements their reliability ranged "from poor (.14) to excellent (.96)" (Tupler et al., 1995). That element-level variability is exactly where an explained, per-element draft helps.

Before building, the founder interviewed 49 neuropsychology and behavioral-health clinicians and practices. One bottleneck came up again and again: much of a clinician's week goes to work that isn't with the child. Scoring by hand is a big part of it. Take a complex-figure drawing, where a child copies a detailed line figure. Someone has to go element by element, judge whether each part is present, shaped correctly and in the right place, then add it up and write it down. The same happens for parent and teacher rating forms. The intake coordinator meanwhile chases missing forms and assembles a pre-assessment packet by hand.

Many of these practices already run their intake and case work in tools like Jira and Jira Service Management. So we asked: what if scoring help were simply another teammate you could assign a work item to, one that shows its work, says how sure it is, and leaves every final call to the clinician?

## What it does

Constellate is a Forge app that turns an Atlassian site into a workspace for a pediatric evaluation team. Follow one synthetic child, **SYN-0003**, through it:

1. **Referral → case.** An "Evaluation referral" arrives through Jira Service Management (service space "Constellate Referrals"). A Forge trigger creates an evaluation case in the Jira project **CNST**, with child items for the parent form, teacher form, complex-figure scoring and the report.
2. **Assign the scoring to an agent.** The clinician opens "Score: Complex Figure — SYN-0003" and, with Jira's **Agents** button next to the status, assigns it to **Constellate Scoring Agent**. This is a `rovo:agentConnector`, an assignable agent that Jira calls over A2A 1.0 JSON-RPC. Our hosted service verifies the Forge Invocation Token against Atlassian's JWKS, downloads the drawing, and runs our own OpenCV scoring engine on it.
3. **An explained draft, not a black box.** Within seconds the agent:
   - posts a comment with a "Synthetic data — Draft score for clinician review" banner
   - adds a per-element table for all 18 rubric elements: score, confidence and a plain-English note, with ⚠️ on low-confidence elements
   - attaches an **annotated drawing** with every element boxed and colour-coded
   - stores the draft in the work item's `constellate.draftScore` property and adds the `constellate-drafted` label
   - moves the item to **Needs Clinician Review**

   In our live run it drafted **22/36 at 76% overall confidence**.
4. **The clinician decides.** In the **Constellate Review** issue panel (opened from the work item's *View app actions* menu) the clinician sees the annotated drawing next to the table and chooses Accept, Adjust or Reject for each element. Nothing is pre-accepted, and "Save review" stays disabled until all 18 elements have a decision. In our run the clinician adjusted one element (E08, small square: 0.5 → 1) and accepted the rest. The panel recorded "17/18 elements accepted unchanged; final total 22.5/36" and moved the item to **Scored**.

   At the top of the panel, **Check these first** lists the elements the clinician should look at before the rest. An element appears there for either of two reasons:
   - the agent's confidence is low
   - the clinicians at this practice adjusted or rejected it in at least 25% of at least 3 past reviews (for example, "Clinicians adjusted this in 2 of 5 past reviews")

   The panel works this out from the stored review records, so the agent's draft gets more useful the more a practice reviews. It is guidance only and never changes a score.
5. **Trust you can measure.** The **Constellate — Scoring Agreement** page is built from the stored clinician review records. It shows:
   - items scored
   - % of elements accepted unchanged
   - mean |adjustment|
   - final − agent total
   - time from assignment to approval
   - draft rejection rate
   - a decisions donut chart, a per-element agreement bar chart, and **Elements clinicians adjust most**

   A practice can see where the agent is reliable and where clinicians keep correcting it.
6. **Intake on autopilot, in Rovo Chat.** The **Intake Coordinator** (`rovo:agent`) uses reusable actions to answer things like "What's missing for SYN-0002?" or, across every case, "Which cases have parent–teacher conflicts?". Cases can be named by their pseudonymous ref. In our run it reported that case CNST-6 (SYN-0002) was 3/8 complete and that the teacher form was missing, so parent–teacher differences couldn't be compared yet. It offered to draft a teacher reminder. When asked, it ran **Generate pre-assessment brief** (a CREATE action, confirmed by the user). That created the Confluence page "Pre-assessment brief — SYN-0007 (Synthetic)", linked from the Jira case.
7. **One-click setup.** The **Constellate Setup** admin page creates everything the demo needs, and each step is safe to re-run:
   - the CNST project
   - the "Needs Clinician Review" and "Scored" statuses and transitions
   - the JSM service space and request type
   - the Confluence space
   - 8 synthetic cases at different stages

## How we built it

### Architecture

```
                         ┌──────────────────────── Atlassian Cloud site ────────────────────────┐
 Parent / school         │                                                                       │
 ── JSM request ───────▶ │  JSM "Constellate Referrals" → "Evaluation referral"                  │
                         │        │ avi:jira:created:issue  (trigger referral-created-trigger)   │
                         │        ▼                                                              │
                         │  Jira project CNST: Case SYN-000x + 4 child items                     │
                         │        │                                                              │
 Clinician assigns ────▶ │  "Score: Complex Figure" ──assign──▶ Constellate Scoring Agent        │
                         │                                      (rovo:agentConnector)            │
                         └────────────────────────────────────────────┬──────────────────────────┘
                                   A2A 1.0 JSON-RPC, FIT-signed       │  (and Rovo action score-work-item
                                                                      │   via Forge Remote endpoint)
                                                                      ▼
                         ┌──────────── Constellate scoring service (Python, FastAPI) ────────────┐
                         │  verify Forge Invocation Token (Atlassian JWKS, RS256, aud/iss/exp)   │
                         │  SendMessage → TASK_STATE_WORKING; background pipeline:               │
                         │   fetch drawing → OpenCV engine (18-element rubric ccf-1.0)           │
                         │   → upload annotated PNG → issue property constellate.draftScore      │
                         │   → labels → transition "Needs Clinician Review"                      │
                         │   → ADF comment → GetTask returns TASK_STATE_COMPLETED                │
                         └────────────────────────────────────────────┬──────────────────────────┘
                                                                      ▼
                         ┌──────────────────────── Forge app (Node 24) ──────────────────────────┐
                         │  jira:issuePanel "Constellate Review" (UI Kit)                         │
                         │    Accept / Adjust / Reject → review record in Forge KVS → "Scored"   │
                         │  jira:globalPage "Constellate — Scoring Agreement" (from KVS records) │
                         │  rovo:agent "Intake Coordinator" + actions + rovo:skill               │
                         │    generate-preassessment-brief → Confluence page + Jira remote link  │
                         │                                 → graph:connector (Teamwork Graph)    │
                         │  jira:adminPage "Constellate Setup"                                   │
                         └───────────────────────────────────────────────────────────────────────┘
```

### The pieces

- **Forge app** (`forge-app/`, Node 24 runtime, UI Kit with `render: native`). It has a review panel, an agreement dashboard, a setup page, a referral trigger, the Rovo agent, actions and skill, and a Teamwork Graph connector. Review records live in Forge KVS. Draft scores live in the Jira issue property `constellate.draftScore`.
- **Scoring service** (`scoring-service/`, Python FastAPI). This is the remote for the assignable agent (A2A 1.0 JSON-RPC over `/a2a/json-rpc`) and for the `score-work-item` Rovo action. It runs **our own classical computer-vision engine**: OpenCV and numpy, with no learned model and no LLM.
  - It binarises the ink and estimates page rotation.
  - It registers the canonical figure to the drawing with a chamfer-distance search.
  - For each of the 18 elements it measures coverage, shape and displacement, then maps them to 2 / 1 / 0.5 / 0. Each element also gets a confidence based on how far its measurements are from the decision thresholds.
- **Security.** Every call from Atlassian carries a Forge Invocation Token. The service verifies it against Atlassian's JWKS (RS256; `aud` = our app ARI; `iss` = `forge/invocation-token`; `exp`). Jira writes use the forwarded app system token. OAuth tokens live in memory for one run only and are never logged or stored. In the review panel, the reviewer identity always comes from the Forge-signed context, never from the client.
- **Original test material.** The drawing task is **our own Rey-Osterrieth-style figure** (CCF-1) with **our own 18-element rubric in our own words** (`scoring-service/rubric.json`). There are no copyrighted test materials or proprietary scoring manuals.
- **No Forge LLM APIs.** Rovo does the agent reasoning. Our own CV service does the scoring.

### Forge modules (`forge-app/manifest.yml`)

| Module type | Key | Purpose |
|---|---|---|
| `rovo:agentConnector` | `constellate-scoring-agent` | Assignable **Constellate Scoring Agent** (A2A 1.0, JSON-RPC transport, `productContexts: jira`) |
| `rovo:agent` | `intake-coordinator` | **Intake Coordinator** in Rovo Chat |
| `rovo:skill` | `constellate-case-intake` | Packages the intake actions as a reusable skill (`forge-app/skills/constellate-case-intake/SKILL.md`) |
| `action` | `score-work-item` (UPDATE) | Draft-scores the drawing on any work item. It calls the same pipeline as the assignable agent through a Forge Remote endpoint, so **any Rovo agent can use it** |
| `action` | `check-case-completeness` (GET) | Checklist of what a case still needs |
| `action` | `flag-informant-conflicts` (GET) | Compares parent and teacher rating domains and flags differences for the clinician to explore |
| `action` | `draft-teacher-reminder` (GET) | Drafts a polite reminder using only the pseudonymous ref. It never sends anything |
| `action` | `summarize-case-status` (GET) | Case status across child items, including scoring stage and agreement |
| `action` | `generate-preassessment-brief` (CREATE) | Creates or refreshes the Confluence brief and links it from the case. Falls back to a Jira comment |
| `action` | `list-cases` (GET) | Every case with its child ref, forms received, scoring stage, parent–teacher conflicts and what is missing, for cross-case questions |
| `endpoint` | `a2a-json-rpc`, `score-action-endpoint` | Forge Remote endpoints to the scoring service (app system + user tokens) |
| `remotes` | `constellate-remote` | The hosted scoring service |
| `trigger` | `referral-created-trigger` | `avi:jira:created:issue` → turns an "Evaluation referral" into a case and child items (idempotent) |
| `jira:issuePanel` | `constellate-review-panel` | **Constellate Review**, the clinician's Accept / Adjust / Reject panel |
| `jira:globalPage` | `constellate-dashboard` | **Constellate — Scoring Agreement** dashboard |
| `jira:adminPage` | `constellate-setup`, `constellate-setup-start` | **Constellate Setup**; the second is the "Get started" page |
| `graph:connector` | `constellate-graph` | Pushes each brief to Teamwork Graph as an `atlassian:document` associated with the case |
| `function` | `referral-handler`, `intake-*`, `graph-connection`, `review-resolver`, `dashboard-resolver`, `setup-resolver` | Handlers and resolvers. The issue panel and the dashboard use separate resolvers; the panel only acts on the work item Forge signs into its context |

## How it meets the main technology requirement

Constellate is a **Forge app** (`forge-app/manifest.yml`, app compatibility: Jira required, Confluence optional). It integrates four Atlassian products through Forge modules and APIs:

| Product | How Constellate uses it |
|---|---|
| **Jira** | Project CNST, the case and child work items, and custom statuses "Needs Clinician Review" and "Scored" with transitions. Issue properties `constellate.draftScore` and `constellate.case`. Attachments for the drawing and the annotated image, plus ADF comments. Modules: `jira:issuePanel` (Constellate Review), `jira:globalPage` (Scoring Agreement), `jira:adminPage` (Setup) and a `trigger` on `avi:jira:created:issue`. |
| **Jira Service Management** | Setup creates the service space "Constellate Referrals" with the request type "Evaluation referral". A referral automatically becomes a case and child items through the trigger, which recognises the request type through the Service Management REST API. |
| **Confluence** | `generate-preassessment-brief` creates or updates "Pre-assessment brief — SYN-000x (Synthetic)" in the CNST space (Confluence REST v2), and adds a Jira remote link from the case to the page. |
| **Rovo** | An assignable agent (`rovo:agentConnector`, A2A), a chat agent (`rovo:agent`), seven reusable `action` modules and a `rovo:skill`. |

We call no Forge LLM APIs. Rovo provides the agent reasoning, and our own hosted CV service (a Forge Remote) does the scoring.

## Category

**Apps for Specialized Industries.** Constellate is for pediatric neuropsychology and behavioral-health evaluation teams. It gives healthcare experts the context to do their best work:
- an explained, element-level draft score for clinician review
- a measured agreement loop
- a ready-made pre-assessment brief

The clinician always makes the final call.

## Bonus prizes

### Best Agents

We ship all three kinds of agent module, and they share one pipeline.

| What | Module / key | Where judges see it |
|---|---|---|
| **Assignable agent** (A2A) | `rovo:agentConnector` `constellate-scoring-agent` ("Constellate Scoring Agent") | First enable the agent once (Agents → See all agents → search "Constellate" → open it → **Start session**). Then open CNST → "Score: Complex Figure — SYN-0003" → **Agents** button next to the status → **Constellate Scoring Agent**. Within about 10–30 s you'll see a comment with the per-element table and the annotated drawing, and the status changes to *Needs Clinician Review*. You can also @mention it in a comment. Video 0:10–1:55. |
| **Chat agent** | `rovo:agent` `intake-coordinator` ("Intake Coordinator") | **Ask Rovo** (top right) → change agent → **Intake Coordinator**. Ask "What's missing for SYN-0002?", "Which cases have parent–teacher conflicts?" or "Generate the pre-assessment brief for SYN-0007" (then **Confirm**). Video 2:38–3:03. |
| **Reusable actions** | `score-work-item`, `check-case-completeness`, `flag-informant-conflicts`, `draft-teacher-reminder`, `summarize-case-status`, `generate-preassessment-brief`, `list-cases` | **Rovo Studio → Agents → (any agent) → Actions**. `score-work-item` is the same scoring pipeline as the assignable agent, exposed as an action **any other Rovo agent can call** (for example "score CNST-12"). The Intake Coordinator uses all seven. |
| **Reusable skill** (Preview) | `rovo:skill` `constellate-case-intake` | `forge-app/skills/constellate-case-intake/SKILL.md`. It packages the six intake actions and `score-work-item` with guidance on using them safely (synthetic, pseudonymous, no clinical determinations). The Intake Coordinator lists it under `skills`. |

Why it's a strong agent entry:
- **The assignable agent is real.** It's a remote A2A agent with Forge Invocation Token verification, an async task model (`SendMessage` → `GetTask`, cancel support, input-required when no drawing is attached), and auditable writes back to Jira.
- **Its output is designed for a human in the loop.** You get per-element confidence and an annotated image, and there is a review panel where every element needs an explicit clinician decision.
- **Agreement is tracked.** Each review is stored and aggregated, so trust in the agent is earned and visible instead of assumed.

### Teamwork Graph

- **Implemented.** `graph:connector` `constellate-graph` (`objectTypes: atlassian:document`, using `@forge/teamwork-graph` `setObjects`).
  - Each time a pre-assessment brief is published, the brief is pushed as an `atlassian:document` **associated with the case work item** (`associations: issueIdOrKeys`). It can then surface in Atlassian Search and Rovo alongside the case.
  - The object carries **metadata only**: title, link, the pseudonymous ref and a fixed description. It carries no ratings, scores or free text, in line with the connector policy on health data.
- **Needs a one-time admin step.** Admin → Apps → Connected apps → Constellate → Connections → Teamwork Graph → **Connect**.
- **Status: pending verification.** The connector and push are implemented, guarded (a push without a connection returns `{pushed:false, reason}` and never breaks the brief), and pass `forge lint`. We have **not yet verified a live push** on our demo site. [LEAD: update after verification. Either "Verified on <date>: brief appears in Rovo search for the case", or keep this note.]

## Evaluation results (synthetic)

We scored 30 held-out **synthetic** drawings (540 element ratings) that were never used for tuning. Thresholds and the confidence calibration were tuned on a separate 80-drawing development set. Reproduce with `python scoring-service/eval.py`. Full report: `scoring-service/EVAL_RESULTS.md`.

| Metric | Value |
|---|---|
| Per-element exact agreement | **81.9%** |
| Per-element within one step (0 / 0.5 / 1 / 2) | **95.2%** |
| Total-score mean absolute error | **1.02 / 36** |
| Pearson r, total scores | **0.980** |
| Mean confidence when the engine is right | 0.83 |
| Mean confidence when the engine is wrong | 0.61 |
| Mean processing time per drawing | ~1.1 s |

The confidence gap (0.83 when right vs 0.61 when wrong) is what makes the ⚠️ flags useful: low-confidence elements are where the clinician should look first. The hardest elements are small details close to other strokes (E15 "Cross in small square", 57% exact; E08 "Small square", 67%). E08 is the element our clinician adjusted in the live demo.

**These are synthetic drawings that we generated ourselves. The engine is not clinically validated.** The numbers show the pipeline works end to end and is internally consistent. They are not evidence of agreement with clinicians on real children's drawings.

### How this compares to published work (context, not a head-to-head)

Published automated scorers for the original Rey figure, tested on real drawings, report close agreement with trained raters. For example, one large study reports total-score mean absolute error of about 1.1 points, against about 2.15 for clinicians (Langer et al., as summarised by Andersen et al., 2026). The review concludes that "well-designed automated systems can achieve, and in some cases surpass, expert-level performance." Our results come from our own synthetic figure and drawings, so they are **not directly comparable**. They do suggest the approach is in a realistic range, and they show why we keep a clinician in the loop until we validate on real drawings.

## References

- Andersen SL, Lundervold AJ, Ronold EH. Automated versus human scoring of the Rey-Osterrieth Complex Figure Test: a rapid review. *Front. Psychiatry* 16:1746720 (published Jan 2026). https://doi.org/10.3389/fpsyt.2025.1746720
- Braddock B, et al. Improving Access to Autism Evaluation (title shortened). *Mo Med* 2024;121(3):225–230. PMID 38854594.
- Loring DW, et al. Simplifying Complex Figure scoring: Data from the Emory Healthy Brain Study and initial clinical validation. *J Int Neuropsychol Soc* 2024;30(10):992–997. https://doi.org/10.1017/S1355617724000584
- Tupler LA, Welsh KA, Asare-Aboagye Y, Dawson DV. Reliability of the Rey-Osterrieth Complex Figure in use with memory-impaired patients. *J Clin Exp Neuropsychol* 1995;17(4):566–579. https://doi.org/10.1080/01688639508405146

## Challenges we ran into

- **Making an assignable agent from scratch.** The `rovo:agentConnector` A2A contract is new.
  - We had to get Forge Invocation Token verification exactly right (JWKS caching and rotation, ARI audience).
  - Jira's request has a time limit, so the agent answers `TASK_STATE_WORKING` within milliseconds and finishes scoring in the background.
  - The task state has to survive restarts so Jira's `GetTask` polling keeps working.
- **Explainable scoring without a learned model.** We had no real drawings and no budget for LLM calls. We built a classical CV engine that registers our figure to a child's drawing and scores each element, and we calibrated its confidence so that "low confidence" really means "check this".
- **Designing for the clinician's final say.** We didn't want "accept all" to be the path of least resistance. The panel pre-accepts nothing, highlights low-confidence rows, and refuses to save if the agent re-ran while the clinician was reviewing (stale-draft protection).
- **Rendering a Jira attachment in UI Kit.** The UI Kit `Image` can't send Jira auth. The resolver fetches the annotated image as the app and passes it as a size-capped data URI, with a link fallback.
- **Multi-product setup that judges can run.** A single admin page creates the project, workflow statuses, JSM space, Confluence space and synthetic data. Every step can be re-run and shows a manual checklist if a permission is missing.

## Accomplishments that we're proud of

- A real, end-to-end assignable agent. Assign a Jira work item, and seconds later there is an explained draft, an annotated drawing and a status change, verified live on a Forge demo site.
- **81.9% exact / 95.2% within-one-step** per-element agreement on held-out synthetic drawings, with confidence that tracks correctness.
- A review loop that produces **agreement data**: "17/18 elements accepted unchanged" is recorded, aggregated and visible per element.
- Four Atlassian products working together around one child's case: Jira, JSM, Confluence and Rovo.
- An original figure and rubric written in our own words, so no licensed test material is involved.

## What we learned

- Clinicians don't want an AI that "does the scoring". They want one that does the tedious first pass, shows its reasoning and admits uncertainty. Per-element confidence and an annotated image matter more than a single total.
- Agents work best as teammates inside the tools a team already uses. Being assignable is a natural interface: the work item is the conversation, and the status is the handoff.
- Measuring agreement between agent and clinician from the very first review is how you earn trust, and it tells you which rubric elements need work next.
- Reusable actions pay off. Because `score-work-item` and the intake actions are modules, the same capability serves the assignable agent, the chat agent and any agent a practice builds in Rovo Studio.

## Limitations

- **Synthetic data only.** Every case, drawing, rating form and review in the demo is synthetic and labelled "Synthetic" in the UI.
- **Not clinically validated.** The evaluation compares the engine with the labels of drawings we generated. It says nothing yet about agreement with clinicians on real children's drawings.
- **Not HIPAA-ready.** This build is a demo deployment. Do not enter real patient information.
- **Our own drawing task.** The complex figure is our own Rey-Osterrieth-*style* figure (CCF-1) with our own 18-element rubric. It is not the published Rey-Osterrieth Complex Figure or its scoring system, and the scores are not interchangeable with it.
- **Rovo required for the agents.** The assignable Scoring Agent and the Intake Coordinator need a Rovo-enabled site, for example a Forge demo site or Jira Standard / Premium / Enterprise. The review panel, dashboard and setup page work without Rovo.
- **Teamwork Graph** needs a one-time admin Connect, and live verification is pending (see above).
- The rating-form items are generic placeholders, not a published rating scale.

## What's next

1. **Clinical validation.** Work with a research PI on consented, de-identified drawings scored independently by two clinicians, and measure agent–clinician agreement against them.
2. **A HIPAA-compliant deployment.** This means a BAA-covered hosting environment for the scoring service, data residency, audit logging and a review of what may live in Jira, Confluence and Teamwork Graph.
3. **More tasks.** The same assign → draft → review → agreement loop could support other hand-scored tasks and freely available rating scales.
4. **Learning from corrections.** Use the per-element agreement data to show where the engine needs work, with the clinician's decision always final.

## Try it

- **Installation link:** https://developer.atlassian.com/console/install/1884e717-0ad0-4744-b067-49d3ada0f142?signature=AYABeNacOCgl2n5h1uqi55KJRfgAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucB%2FKxIOCK3CcOJzCZhbUglWQAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDLPVgh6zOHsCDQrFAwIBEIA7k%2F4C8T0FcdxKfhldILzJoDN0CrBhLZAXPkMy3ESjT7fNNgB4hVkPfmajdKjrLSCOrUotj9RYZ1vrAwkAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgEMD0CGaG83rDpY22%2FMIe8rAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMOI%2BIJlTPob4mglSXAgEQgDvvVRpcf6%2FaZRp5cnEEiGVBCGuQMGRSZhusppNX%2BWCgH4NTCxe828tqm%2FtVgEEOkd710STSJyg0tzGfjAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAWCi8bI3KzlciQytMeBSx%2FYAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxCQNE1SCb1mo3w2AACARCAO9b0kpe7U7v3i4eZsVbS2DTFkTbk%2FztuEGDlsrYFnzzhgzI7WSwFylVk%2BKxFEoK5Uig%2FswJ6vq8A7NqAAgAAAAAMAAAQAAAAAAAAAAAAAAAAAD3aMNjyRO%2Bcqn2LyXrndbP%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKcnfWC2LG31k0kiERGYri8yYQ%2B1%2FyJVgmJQR9ByJLpVbol%2FCqtMFuSCRN7ZtEoyXzrRcgDJ15C4YmFaJvfCJtB0G4%3D&product=jira&product=confluence
- **Judge install and test guide:** [`docs/JUDGE_INSTRUCTIONS.md`](JUDGE_INSTRUCTIONS.md). It takes about 10 minutes to install and set up with **Constellate Setup → Load synthetic demo data**, then a 5-minute guided test.
- **Demo video:** {{YOUTUBE_LINK}}
- **Project page:** https://constellate-scoring.fly.dev/
- **Code:** https://github.com/myramay/buildday/tree/codegeist-forge

## Built with

- Atlassian Forge (Node 24 runtime, UI Kit / `@forge/react`, `@forge/api`, `@forge/bridge`, `@forge/resolver`, `@forge/kvs`, `@forge/events`, `@forge/teamwork-graph`)
- Rovo: `rovo:agentConnector` (A2A 1.0 JSON-RPC), `rovo:agent`, `action`, `rovo:skill`
- Jira, Jira Service Management, Confluence (REST v3 / Service Management REST / Confluence REST v2)
- Teamwork Graph (`graph:connector`)
- Forge Remote with Forge Invocation Token (JWT, RS256, JWKS)
- Python, FastAPI, Uvicorn, httpx, PyJWT
- OpenCV, NumPy, Pillow
- SQLite (agent task store)
- Docker, Fly.io
- JavaScript / React, Node test runner, pytest
