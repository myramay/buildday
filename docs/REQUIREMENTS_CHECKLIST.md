# Codegeist 2026 requirements checklist

Status legend: ☐ not started · ◐ in progress · ☑ done and verified · ✗ cut (reason given)

## Submission requirements (Devpost)
| # | Requirement | Where satisfied | Status |
|---|---|---|---|
| S1 | Forge app integrating ≥1 Atlassian product | `forge-app/manifest.yml`: Jira, JSM, Confluence, Rovo. Verified live on the demo site on 2026-12-05. | ☑ |
| S2 | Installation link + full install/test instructions | `docs/JUDGE_INSTRUCTIONS.md`, `docs/INSTALL_LINK.txt`. Production is deployed; Distribution → Sharing with anyone is on; the scoring service is always on at constellate-scoring.fly.dev. | ☑ (a production install on a second site is not yet tested) |
| S3 | Demo video < 5 min, public YouTube, shows end to end + bonus specifics | `docs/VIDEO_SCRIPT.md` (4:20, 15 shots); the founder records and uploads it | ◐ |
| S4 | Category + bonus prizes identified, with supporting material | `docs/SUBMISSION.md` | ☑ drafted (founder fills the YouTube link and a sourced wait-time figure) |
| S5 | Explanation of how the app meets the main tech requirement | `docs/SUBMISSION.md` §Tech | ☑ drafted (founder fills the YouTube link and a sourced wait-time figure) |
| S6 | Devpost form text prepared | `docs/SUBMISSION.md` | ☑ drafted (founder fills the YouTube link and a sourced wait-time figure) |
| S7 | No Forge LLM APIs used | No `@forge/llm` dependency or calls. Rovo does the reasoning; our own CV service does the scoring. | ☑ |
| S8 | Submitted before Dec 22, 2026 12:00 PT | the founder submits | ☐ |

## Category: Apps for Specialized Industries (healthcare)
| Item | Where | Status |
|---|---|---|
| Gives clinicians context to do their best work | review panel (explained per-element draft), Intake Coordinator, pre-assessment brief | ☑ |
| Synthetic data only, labelled "Synthetic" in the UI | panel, dashboard, comments, Confluence brief, seed, agent help text | ☑ |
| Never uses "diagnosis" | Phase 3 grep: no user-visible occurrences | ☑ |
| Clinician has final say | Accept / Adjust / Reject; nothing is final until the clinician saves | ☑ verified live (CNST-14 → Scored) |
| No copyrighted materials | `scoring-service/rubric.json` (original CCF-1 figure, our own words); `cbc-demo-1` checklist in our own words | ☑ |

## Bonus: Best Agents (Rovo / assignable)
| Criterion | Module | File | Status |
|---|---|---|---|
| `rovo:agentConnector` (assignable agent) | `constellate-scoring-agent` → A2A remote | `forge-app/manifest.yml`, `scoring-service/app/agent/` | ☑ verified live: assignment → FIT-verified A2A → draft 22/36 → comment + annotated image + Needs Clinician Review |
| `rovo:agent` | `intake-coordinator` | `forge-app/manifest.yml`, `forge-app/src/intake/` | ☑ verified in Rovo Chat |
| Reusable actions other agents can invoke (☑ verified: completeness, conflicts, brief) | `score-work-item`, `check-case-completeness`, `flag-informant-conflicts`, `draft-teacher-reminder`, `summarize-case-status`, `generate-preassessment-brief` | `forge-app/manifest.yml` | ☐ |
| `rovo:skill` (Preview) packaging the actions | `constellate-case-intake` | `forge-app/skills/` | ☑ deployed |

## Bonus: Teamwork Graph
| Criterion | Approach | Status |
|---|---|---|
| Connect data into the graph | `graph:connector` + `@forge/teamwork-graph` `setObjects`: each pre-assessment brief is pushed as an `atlassian:document` associated with the case work item. Needs a one-time admin **Connect**. | ◐ implemented and deployed; live push not yet verified |
| Consume the Teamwork Graph API | `requestTeamworkGraph`, curated queries (Preview, needs an org admin) | ✗ cut: no curated query covers work item → our document, and new apps can't run raw Cypher (see FORGE_NOTES Part 3) |

## Judging criteria (20% each)
| Criterion | How we address it | Evidence |
|---|---|---|
| Technological Implementation | a real A2A agent with FIT verification; a CV scoring service with an eval harness; Jira REST pipeline (attachments, properties, transitions); KVS review records; Rovo agent + actions | `scoring-service/eval.py` results; Phase 3 review |
| Design | coherent clinical flow: referral → case → agent draft → review → dashboard → brief; a clean UI Kit panel and dashboard | screenshots, video |
| Potential Impact | 49 clinician interviews; wait times; manual scoring time saved; agreement tracking builds trust | `docs/SUBMISSION.md` |
| Innovation | an assignable AI teammate for clinical scoring with explained, element-level drafts and a measured agreement loop | video |
| Presentation | `docs/VIDEO_SCRIPT.md` under 4:30, following one synthetic child end to end | video |

## Engineering rules
| Rule | Status |
|---|---|
| Work only on `codegeist-forge*`, never on main; no force-push | ☑ |
| No secrets committed | ☑ (the shared secret is set only as a Fly secret) |
| Existing Next.js app tests + build pass | ☑ 32 tests; `next build` OK; tsconfig/eslint exclude the new dirs |
| `forge lint` clean after each manifest change | ☑ (only the expected major-version and system-user approvals) |

## Live verification log (dev environment, demo site, 2026-12-05)
- Setup: project CNST, statuses Needs Clinician Review/Scored with transitions, JSM space CREF + request type "Evaluation referral", Confluence space CNST, 8 synthetic cases loaded.
- JSM request CREF-1 → case CNST-41 + 4 child items, created automatically by the trigger.
- Scoring Agent assignment on CNST-14 → draft 22/36 (76% confidence), ADF comment, annotated attachment, transitioned.
- Review panel: E08 adjusted, 17/18 accepted unchanged, final 22.5/36 → Scored. Dashboard updated.
- Intake Coordinator: answered completeness/conflicts for CNST-6, and created the Confluence brief for CNST-31.
- Known gap: the API-created JSM request type has only a Summary field, so referral details go in the summary.
- Production deploy pointed at https://constellate-scoring.fly.dev; installation link generated 2026-12-06.
- After the review fixes (SYN refs, `list-cases`, resolver hardening): covered by unit tests, not yet re-verified in Rovo Chat.
