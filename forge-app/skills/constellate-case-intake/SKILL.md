---
name: constellate-case-intake
description: Check whether a Constellate evaluation case (synthetic demo data, by child ref such as SYN-0002 or Jira key) is ready, list cases with parent–teacher conflicts or missing items, summarize its status across the parent form, teacher form, complex-figure scoring and report items, flag parent-vs-teacher rating differences, draft a teacher-form reminder, and generate the Confluence pre-assessment brief linked to the case. Scores are draft scores for clinician review; the clinician has the final say.
---

# Constellate case intake

Use this skill when someone asks about the readiness or status of a Constellate evaluation case in Jira, wants to know what is missing, wants informant (parent vs teacher) rating differences, needs a reminder for the teacher rating form, or wants a pre-assessment brief.

## Data model (synthetic only)
- A case is a Jira work item with label `constellate-case`. Its child items are sub-tasks identified by label: `constellate-parent-form`, `constellate-teacher-form`, `constellate-score-cfig` (Score: Complex Figure) and `constellate-report`.
- Children are identified only by a pseudonymous ref such as `SYN-0007`. Never ask for or repeat real names or contact details.
- Ratings use the "Constellate Behavior Checklist (demo)", our own generic checklist. Domain scores are mean item ratings from 0 to 3 in five domains: attention, activity level, mood, social, learning.

## Tools
The case tools take an optional `caseKey`: either the pseudonymous child ref (for example `SYN-0002`) or a Jira key of the case, one of its child items or its referral (for example `CNST-10`). If omitted, they use the work item the user is viewing. Child item, referral and SYN refs are resolved to the case automatically. For questions across cases, call `list-cases` instead.

| Tool | Use it to |
|---|---|
| `check-case-completeness` | list checklist items (forms received, drawing attached, draft score, clinician review, report) and what is missing |
| `summarize-case-status` | give a concise status, including the scoring stage and clinician-vs-agent agreement |
| `flag-informant-conflicts` | list domains where parent and teacher domain scores differ by at least `threshold` (default 1.0) |
| `draft-teacher-reminder` | return reminder text for the teacher form. It is never sent automatically |
| `generate-preassessment-brief` | create or refresh the Confluence brief and link it to the case. If Confluence is unavailable, it falls back to a Jira comment and says so |
| `list-cases` | list every case with child ref, forms received, scoring stage, parent–teacher conflicts and what is missing. Use it for cross-case questions such as "Which cases have parent–teacher conflicts?" |
| `score-work-item` | draft a score for clinician review on a "Score: Complex Figure" work item (input `issueKey`) |

## Rules
1. Start any case answer with "(Synthetic demo data.)".
2. Call the tools rather than inferring status from memory.
3. Call agent scores "draft scores for clinician review". Only clinician-approved scores are final. Never offer a clinical determination or interpret what ratings mean about the child.
4. Present rating differences as topics for the clinician to explore with both informants.
5. If a tool returns `error: true`, relay its `message` and suggest the next step.
6. Tell the user that reminder text has not been sent.
