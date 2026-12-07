# Constellate Evaluations (Forge app) — Privacy policy

_Codegeist 2026 demo build. Last updated 2026-12-06._

**Synthetic data only.** This app is a demonstration. Do not enter real patient or child information. All demo cases use pseudonymous references (for example `SYN-0007`) and are labelled "Synthetic".

## What the app stores
- **In your Atlassian site** (Jira issue properties, comments, attachments; Confluence pages): synthetic case details, draft scores for clinician review, annotated drawings, review summaries and pre-assessment briefs.
- **In Forge storage** (hosted by Atlassian): review records with the reviewing user's Atlassian **account ID**, timestamps and element scores; app configuration (project key, Confluence space key).
- **Teamwork Graph** (only if an admin clicks Connect): the title, link and pseudonymous reference of each pre-assessment brief.

## What leaves Atlassian
When a work item is assigned to the Constellate Scoring Agent, or when the score action runs, the drawing attachment is sent over HTTPS to the Constellate scoring service (`constellate-scoring.fly.dev`). The service scores the drawing in memory and writes the results back to Jira. It does not keep drawings. Short-lived task records (task id, work item key, site id and status) are kept on that service only so Jira can poll the agent task. The Atlassian access tokens forwarded with a request are held in memory for that run only, and are never written to disk or logs.

## What we don't do
We don't sell data, we don't use it for advertising, and we don't call third-party AI or LLM services. The scoring uses our own computer-vision code. The Rovo agent's reasoning runs inside Atlassian Rovo.

## Retention and deletion
Uninstalling the app removes its Forge storage. "Remove demo data" on the Constellate Setup page deletes the synthetic work items and seeded review records. Questions and requests: https://github.com/myramay/buildday/issues
