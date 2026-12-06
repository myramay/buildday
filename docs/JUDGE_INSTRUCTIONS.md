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

## 2. Install the app

1. Open the installation link: **{{INSTALL_LINK}}**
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
| **2. Create workflow statuses** | Adds **Needs Clinician Review** and **Scored** to the CNST workflow. Every status can move to them. | A manual checklist appears. The app keeps working with fallback statuses (*In Review* or *Done*, or the label `constellate-needs-review`). |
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

## 4. Five-minute guided test

| # | Do this | What you should see | Criteria shown |
|---|---|---|---|
| 1 | Open **CNST**. Find **"Score: Complex Figure — SYN-0003"**. Open it and look at the attached synthetic drawing. | A real case structure: a case with child items for parent form, teacher form, scoring and report. | Impact, Design |
| 2 | Set **Assignee → Constellate Scoring Agent**. | Within about 10–30 s the agent posts a comment with: a "🧪 Synthetic data — Draft score for clinician review" panel, a per-element table (18 elements, score, confidence, ⚠️ on low-confidence elements), flags, and a link to the annotated image (`constellate-annotated-….png`). The item moves to **Needs Clinician Review**. | Tech implementation, Innovation, **Best Agents** (assignable agent via `rovo:agentConnector`) |
| 3 | On the same work item, open the **Constellate Review** panel. | The annotated image, with each element boxed and color-coded, and the per-element table. | Design |
| 4 | Change one element's score (**Adjust**), accept the rest, then **Save review**. | A comment like "Clinician review recorded: 17/18 elements accepted unchanged; final total …/36". The item moves to **Scored**. The clinician has the final say. | Impact, Design |
| 5 | Open **Apps → Constellate — Scoring Agreement** (Jira top navigation). | Items scored, % of elements accepted unchanged (overall and per element), mean adjustment, time from assignment to approval, and the hardest elements. Seeded records are badged **Synthetic seed**, and a toggle excludes them. Your review from step 4 is included. | Tech implementation, Presentation |
| 6 | Open **Rovo Chat → Browse agents → Intake Coordinator** and ask: **"What's missing for SYN-0002?"** | The agent says the teacher rating scale is still missing (via the `check-case-completeness` action) and can draft a reminder. | **Best Agents** (`rovo:agent` + reusable actions) |
| 7 | Ask: **"Any parent–teacher conflicts?"** | It flags items where parent and teacher ratings differ by 2 or more, for example SYN-0003 (activity level) and SYN-0005 (emotional regulation). | Innovation |
| 8 | Ask: **"Generate the pre-assessment brief for SYN-0003"** | A Confluence page appears in the CNST space and is linked from the case. Without Confluence, the brief is posted as a Jira comment. | Tech implementation, Presentation |
| 9 | Open the Confluence page from the link on the case. | A synthetic brief: referral, forms status, informant conflicts, and the draft-score status, ready for the clinician. | Impact |

**Bonus categories — where to look**
- **Best Agents:** this app ships three kinds of agent module.
  - **Constellate Scoring Agent** is an assignable agent (`rovo:agentConnector`). Assign it to any "Score: Complex Figure" item, or @mention it in a comment.
  - **Intake Coordinator** is a `rovo:agent`.
  - **Reusable actions** can be invoked by any Rovo agent: `score-work-item`, `check-case-completeness`, `flag-informant-conflicts`, `draft-teacher-reminder`, `summarize-case-status` and `generate-preassessment-brief`. Open them in Rovo Studio → Agents → your agent → Actions to reuse them.
- **Teamwork Graph:** when a brief is generated, the case and its brief are linked as connected objects (`graph:connector`).
  - To enable it, an org admin clicks **Connect** once under *Admin → Connected apps → Constellate → Teamwork Graph*.
  - Linked work then appears in Rovo search and on the case's related content. See `docs/SUBMISSION.md` for the current status of this integration.

Want to try it again? Assign **SYN-0004** to the agent, or open **SYN-0005** or **SYN-0006**. Those drafts are ready to review straight away.

## 5. Troubleshooting

| Symptom | Fix |
|---|---|
| "Constellate Scoring Agent" is not in the assignee list | Rovo must be active on the site. Open **Rovo Chat → Browse agents** and make sure the Constellate agents are **enabled**, then reload the work item. Agents from production installs work for every user. |
| The agent posts a comment saying no drawing was found | The work item needs a PNG/JPEG attachment whose name does not start with `constellate-annotated-`. Use SYN-0003 or SYN-0004, or re-run *Load synthetic demo data*. |
| The item did not move to *Needs Clinician Review* / *Scored* | The workflow statuses are missing. Run **Setup → 2. Create workflow statuses**, or follow the checklist it shows. Meanwhile the app uses *In Review* or *Done*, or adds the label `constellate-needs-review`. |
| The brief was posted as a Jira comment, not a Confluence page | Confluence is optional. Install the app on Confluence (*Admin → Connected apps*), then press **Setup → 4. Confluence space** again. |
| Setup step 1 fails with 403 | You need the *Administer Jira* permission (site admins have it). |
| Loading demo data stopped halfway | Press **Load synthetic demo data** again. Finished steps are skipped. |
| Starting over | Press **Remove demo data**, then **Load synthetic demo data**. |

*Constellate uses its own 18-element Rey-Osterrieth-**style** complex figure and rubric, written in our own words. It uses no copyrighted test materials and no proprietary scoring manuals. Rating items are our own generic placeholder items.*
