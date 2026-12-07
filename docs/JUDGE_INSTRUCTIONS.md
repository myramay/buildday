# Constellate for Jira: judge install and test guide

**Everything in this app is synthetic.** Every case uses a pseudonymous reference (`SYN-0001` … `SYN-0008`) and the label `synthetic`. There are no real people and no clinical records. Constellate produces **draft scores for clinician review**. The clinician always makes the final scoring decision.

- **Category:** Apps for Specialized Industries (pediatric neuropsychology and behavioral-health evaluation teams)
- **Bonus categories:** Best Agents, and Teamwork Graph
- **Time:** about 10 minutes to install and set up, then a 5-minute guided test

---

## 1. Before you start

| You need | Why |
|---|---|
| An Atlassian Cloud site where you are a **site admin** | Installing from a sharing link needs a site admin. Setup creates a project, so it also needs the *Administer Jira* permission. |
| **Jira** | Required. |
| **Rovo** enabled on the site | Needed for the assignable Scoring Agent and the Intake Coordinator agent. Rovo comes with Jira Standard, Premium and Enterprise. Free developer sites usually lack Rovo Chat and Agents. A **Forge demo site** (enterprise editions of Jira, JSM, Confluence and Rovo) works: run `forge site provision` with the Forge CLI. |
| Confluence (optional) | Used for the pre-assessment brief page. Without Confluence, the brief is posted as a Jira comment. |
| Jira Service Management (optional) | Used for referral intake. The guided test does not need it. |

**You do not need to run anything yourself.** The Constellate Scoring Agent calls our scoring service, which is already hosted. The installation link points the app at it.

## 2. Install the app

1. Open the installation link: **https://developer.atlassian.com/console/install/1884e717-0ad0-4744-b067-49d3ada0f142?signature=AYABeNacOCgl2n5h1uqi55KJRfgAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucB%2FKxIOCK3CcOJzCZhbUglWQAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDLPVgh6zOHsCDQrFAwIBEIA7k%2F4C8T0FcdxKfhldILzJoDN0CrBhLZAXPkMy3ESjT7fNNgB4hVkPfmajdKjrLSCOrUotj9RYZ1vrAwkAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgEMD0CGaG83rDpY22%2FMIe8rAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMOI%2BIJlTPob4mglSXAgEQgDvvVRpcf6%2FaZRp5cnEEiGVBCGuQMGRSZhusppNX%2BWCgH4NTCxe828tqm%2FtVgEEOkd710STSJyg0tzGfjAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAWCi8bI3KzlciQytMeBSx%2FYAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxCQNE1SCb1mo3w2AACARCAO9b0kpe7U7v3i4eZsVbS2DTFkTbk%2FztuEGDlsrYFnzzhgzI7WSwFylVk%2BKxFEoK5Uig%2FswJ6vq8A7NqAAgAAAAAMAAAQAAAAAAAAAAAAAAAAAD3aMNjyRO%2Bcqn2LyXrndbP%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKcnfWC2LG31k0kiERGYri8yYQ%2B1%2FyJVgmJQR9ByJLpVbol%2FCqtMFuSCRN7ZtEoyXzrRcgDJ15C4YmFaJvfCJtB0G4%3D&product=jira&product=confluence**
2. Choose your site and select **Jira**. If Confluence is on the site, you can also connect the app to Confluence later from *Admin → Connected apps*.
3. Review the requested permissions (scopes) and accept them. The scopes cover:
   - Jira work items, comments, attachments and properties
   - Jira configuration (project, statuses, workflow)
   - app storage
   - JSM request types
   - Confluence spaces and pages
4. Wait for the "installed" confirmation. This usually takes under a minute.

## 3. Run Constellate Setup and load the synthetic data

1. In Jira, open **Settings (gear) → Apps**, then choose **Constellate Setup** in the left sidebar. You can also go to *Manage apps → Constellate → Get started*.
2. Press the buttons in order. Each step shows its results line by line, and each step is safe to run again.

| Step | What it does | If it can't finish |
|---|---|---|
| **1. Create / verify project** | Creates the Jira project **CNST**, named "Constellate Evaluations (Synthetic)". To use a different key, type it first. | A precise error is shown, for example a missing admin permission. |
| **2. Create workflow statuses** | Adds **Needs Clinician Review** and **Scored** to the CNST workflow, so every status can move to them. On the project Setup creates (a classic Kanban project) this is fully automatic. | A manual checklist appears. The app keeps working with fallback statuses (*In Review* or *Done*, or the label `constellate-needs-review`). |
| **3. Create referral intake (JSM)** (optional) | Creates the service space "Constellate Referrals" and the request type "Evaluation referral". | A checklist appears. The guided test does not use JSM. |
| **4. Confluence space** (optional) | Saves the space key (default **CNST**). Creates the space if the app is also installed on Confluence. | A checklist appears. Briefs fall back to Jira comments. |
| **5. Load synthetic demo data** | Creates 8 synthetic cases with a progress bar. Takes about 1–2 minutes. | It stops at the failing step with the reason. Press it again to resume. |

3. When loading finishes, the **Synthetic cases** table lists the cases:

| Ref | Stage | What you'll see |
|---|---|---|
| SYN-0001 | New referral just received | Case + 4 child items, no forms yet |
| SYN-0002 | Missing teacher form | Parent form done; teacher form still open |
| **SYN-0003**, **SYN-0004** | **Ready to assign to the agent** | "Score: Complex Figure — SYN-000x" with a synthetic drawing attached, unassigned |
| SYN-0005, SYN-0006 | Needs clinician review | Drawing + annotated image + draft score; status *Needs Clinician Review* |
| SYN-0007, SYN-0008 | Review complete | Seeded clinician review records; status *Scored* (these feed the dashboard) |

**Remove demo data** deletes only work items labelled `synthetic` in the configured project, plus the seeded review records.

## 4. Enable the Constellate agents (once, before first use)

Rovo agents from an app must be enabled on the site before Jira offers them.

1. In Jira, open **Agents → See all agents** (or **Rovo → Browse agents**).
2. Search for **Constellate**.
3. Open **Constellate Scoring Agent** and press **Start session**.
4. Do the same for **Intake Coordinator** if it is not already available in Rovo Chat.

## 5. Five-minute guided test

| # | Do this | What you should see | Criteria shown |
|---|---|---|---|
| 1 | Open the **CNST** project. Find **"Score: Complex Figure — SYN-0003"**, open it and look at the attached synthetic drawing. | A real case structure: a case with child items for parent form, teacher form, scoring and report. | Impact, Design |
| 2 | On that work item, press the **Agents** button next to the status (not the Assignee field) and choose **Constellate Scoring Agent**. | Within about 10–30 s the agent posts a comment with: a "🧪 Synthetic data — Draft score for clinician review" panel, a per-element table (18 elements, score, confidence, ⚠️ on low-confidence elements), flags, and a link to the annotated image (`constellate-annotated-….png`). The item moves to **Needs Clinician Review**. | Tech implementation, Innovation, **Best Agents** (assignable agent via `rovo:agentConnector`) |
| 3 | On the same work item, open **View app actions** (the apps icon) → **Constellate Review**. | The review panel: the annotated image, with each element boxed and color-coded, and the per-element table. | Design |
| 4 | Change one element's score (**Adjust**), accept the rest, then **Save review**. | A comment like "Clinician review recorded: 17/18 elements accepted unchanged; final total …/36". The item moves to **Scored**. The clinician has the final say. | Impact, Design |
| 5 | In the left sidebar, open **Apps → Constellate — Scoring Agreement**. | Items scored, % of elements accepted unchanged (overall and per element), mean adjustment, time from assignment to approval, and the hardest elements. Seeded records are badged **Synthetic seed**, and a toggle excludes them. Your review from step 4 is included. | Tech implementation, Presentation |
| 6 | Press **Ask Rovo** (top right) → change agent → **Intake Coordinator**. Ask: **"What's missing for SYN-0002?"** | The agent says the teacher rating scale is still missing (via the `check-case-completeness` action) and offers to draft a reminder. Cases can be named by their SYN ref or by Jira key. | **Best Agents** (`rovo:agent` + reusable actions) |
| 7 | Ask: **"Which cases have parent–teacher conflicts?"** | Using the `list-cases` action, it lists cases where a parent and teacher **domain mean** differ by **1.0 or more** (domains: Attention, Activity level, Mood, Social, Learning). Expect **SYN-0003** (Activity level and Mood) and **SYN-0005** (Mood). Cases missing a form cannot be compared. You can also ask "What's missing across cases?". | Innovation |
| 8 | Ask: **"Generate the pre-assessment brief for SYN-0007"**, then press **Confirm** when Rovo asks. | A Confluence page "Pre-assessment brief — SYN-0007 (Synthetic)" appears in the CNST space and is linked from the case. Without Confluence, the brief is posted as a Jira comment on the case. | Tech implementation, Presentation |
| 9 | Open the Confluence page from the link on the case. | A synthetic brief: referral, forms status, informant conflicts, and the scoring status, ready for the clinician. | Impact |

Want to try it again? Use the **Agents** button on **SYN-0004**, or open **SYN-0005** or **SYN-0006** → View app actions → Constellate Review. Those drafts are ready to review straight away.

### Optional: referral intake through JSM
If you ran Setup step 3, raise a request in **Constellate Referrals → Evaluation referral**. The request type has only a **Summary** field, so put the synthetic referral in the summary, for example **"Synthetic referral — SYN-0009"**. The trigger reads `SYN-0009` from the summary and creates the case plus its 4 child items in CNST within a few seconds.

**Bonus categories — where to look**
- **Best Agents:** this app ships three kinds of agent module.
  - **Constellate Scoring Agent** is an assignable agent (`rovo:agentConnector`). Assign it with the **Agents** button on any "Score: Complex Figure" item, or @mention it in a comment.
  - **Intake Coordinator** is a `rovo:agent`.
  - **Reusable actions** can be used by any Rovo agent: `score-work-item`, `check-case-completeness`, `flag-informant-conflicts`, `draft-teacher-reminder`, `summarize-case-status`, `generate-preassessment-brief` and `list-cases`. They are also packaged as the `rovo:skill` `constellate-case-intake`. Open them in Rovo Studio → Agents → your agent → Actions to reuse them.
- **Teamwork Graph:** when a brief is generated, the brief is pushed as a connected object associated with the case (`graph:connector`).
  - To enable it, an org admin clicks **Connect** once under *Admin → Connected apps → Constellate → Teamwork Graph*.
  - See `docs/SUBMISSION.md` for the current verification status of this integration.

## 6. Troubleshooting

| Symptom | Fix |
|---|---|
| "Constellate Scoring Agent" is not offered under the **Agents** button | The agent is not enabled yet. Open **Agents → See all agents** (or **Rovo → Browse agents**), search "Constellate", open the agent and press **Start session**, then reload the work item. Rovo must be active on the site. |
| The Intake Coordinator is not in the agent list in Ask Rovo | Enable it the same way (Agents → See all agents → search "Constellate" → open → Start session). |
| I can't find the Constellate Review panel | It is not shown by default. Open the work item's **View app actions** (apps icon) menu and choose **Constellate Review**. |
| The agent posts a comment saying no drawing was found | The work item needs a PNG/JPEG attachment whose name does not start with `constellate-annotated-`. Use SYN-0003 or SYN-0004, or re-run *Load synthetic demo data*. |
| The item did not move to *Needs Clinician Review* / *Scored* | The workflow statuses are missing, or your Jira user may not have permission to transition the item. Run **Setup → 2. Create workflow statuses**, or follow the checklist it shows. Meanwhile the app uses *In Review* or *Done*, or adds the label `constellate-needs-review`. |
| The Intake Coordinator says it can't find a case for a SYN ref | Load the synthetic data first (Setup step 5). Right after loading, Jira search can lag a few seconds; ask again or use the case's Jira key. |
| The brief was posted as a Jira comment, not a Confluence page | Confluence is optional. Install the app on Confluence (*Admin → Connected apps*), then press **Setup → 4. Confluence space** again. |
| Setup step 1 fails with 403 | You need the *Administer Jira* permission (site admins have it). |
| Loading demo data stopped halfway | Press **Load synthetic demo data** again. Finished steps are skipped. |
| Starting over | Press **Remove demo data**, then **Load synthetic demo data**. |

*Constellate uses its own 18-element Rey-Osterrieth-**style** complex figure and rubric, written in our own words. It uses no copyrighted test materials and no proprietary scoring manuals. Rating items are our own generic placeholder items.*
