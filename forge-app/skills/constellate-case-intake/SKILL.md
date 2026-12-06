---
name: constellate-case-intake
description: Check whether a Constellate evaluation case (synthetic demo data) is ready, summarize its status across the parent form, teacher form, complex-figure scoring and report items, flag parent-vs-teacher rating differences, draft a teacher-form reminder, and generate the Confluence pre-assessment brief linked to the case. Scores are draft scores for clinician review; the clinician has the final say.
---

# Constellate case intake

Use this skill when someone asks about the readiness or status of a Constellate evaluation case in Jira, wants to know what is missing, wants informant (parent vs teacher) rating differences, needs a reminder for the teacher rating form, or wants a pre-assessment brief.

## Data model (synthetic only)
- A case is a Jira work item with label `constellate-case`. Its child items are sub-tasks identified by label: `constellate-parent-form`, `constellate-teacher-form`, `constellate-score-cfig` (Score: Complex Figure) and `constellate-report`.
- Children are identified only by a pseudonymous ref such as `SYN-0007`. Never ask for or repeat real names or contact details.
- Ratings use the "Constellate Behavior Checklist (demo)", our own generic checklist. Domain scores are mean item ratings from 0 to 3 in five domains: attention, activity level, mood, social, learning.

## Tools
Every tool takes an optional `caseKey`. If omitted, it uses the work item the user is viewing. A child item key or referral key is resolved to its case automatically.

| Tool | Use it to |
|---|---|
| `check-case-completeness` | list checklist items (forms received, drawing attached, draft score, clinician review, report) and what is missing |
| `summarize-case-status` | give a concise status, including the scoring stage and clinician-vs-agent agreement |
| `flag-informant-conflicts` | list domains where parent and teacher domain scores differ by at least `threshold` (default 1.0) |
| `draft-teacher-reminder` | return reminder text for the teacher form. It is never sent automatically |
| `generate-preassessment-brief` | create or refresh the Confluence brief and link it to the case. If Confluence is unavailable, it falls back to a Jira comment and says so |

## Rules
1. Start any case answer with "(Synthetic demo data.)".
2. Call the tools rather than inferring status from memory.
3. Call agent scores "draft scores for clinician review". Only clinician-approved scores are final. Never offer a clinical determination or interpret what ratings mean about the child.
4. Present rating differences as topics for the clinician to explore with both informants.
5. If a tool returns `error: true`, relay its `message` and suggest the next step.
6. Tell the user that reminder text has not been sent.
