# Constellate for Jira: demo video script (target 4:20, hard limit 5:00)

- **Upload:** public YouTube. Paste the link into `docs/SUBMISSION.md` (`{{YOUTUBE_LINK}}`) and Devpost.
- **Story:** one synthetic child, **SYN-0003**, from case to clinician-approved score to pre-assessment brief.
- **Wording:** always say "draft score for clinician review" and "the clinician has the final say". Never use the d-word (the banned term in CLAUDE.md) in any form. Say "synthetic" out loud at least twice.
- **Captions:** keep a small, persistent caption in a corner for the whole product section: **"All data synthetic: no real children or records"**.

---

## Shot list

| # | Time | On screen (action) | Voiceover | On-screen caption |
|---|---|---|---|---|
| 1 | 0:00–0:20 | Founder on camera, or a simple title card over a slow pan of a paper scoring sheet. Cut to the title "Constellate for Jira". | "As a kid I waited about two years for neuropsychological testing. Today the wait is worse: families wait months to years. I interviewed 49 clinicians and practices, and one bottleneck kept coming up: hours of scoring by hand, element by element, before a clinician can even write the report." | "Families wait months to years for pediatric neuropsych evaluations" → "49 clinician & practice interviews" |
| 2 | 0:20–0:27 | Jira → Settings → Apps → **Constellate Setup**. Scroll briefly past the completed steps (project, statuses, JSM space, Confluence space) to the **Synthetic cases** table. | "Constellate is a Forge app. One setup page creates the project, workflow, service desk and Confluence space, and loads eight synthetic cases." | "Constellate Setup: one-click Jira + JSM + Confluence setup" |
| 3 | 0:27–0:35 | Open the CNST case "Evaluation case — SYN-0003 (Synthetic)". Hover over its child items: parent form, teacher form, Score: Complex Figure, report. | "Here's one synthetic child, SYN-0003. A referral came in through Jira Service Management and became this case with its child items." | "Case SYN-0003 (Synthetic): created from a JSM referral" |
| 4 | 0:35–0:50 | Open **"Score: Complex Figure — SYN-0003"**. Click the attached drawing to preview it, then close the preview. | "Part of this evaluation is a complex-figure drawing: the child copies a detailed figure, and someone scores 18 elements by hand. This is our own original figure and rubric." | "Our own Rey-Osterrieth-style figure + 18-element rubric" |
| 5 | 0:50–1:05 | Click **Assignee** → type "Constellate" → choose **Constellate Scoring Agent**. | "So instead, I assign the work item to the Constellate Scoring Agent, just like a teammate. This is a Rovo agent connector: an assignable agent that Jira calls over the A2A protocol. Our service verifies Atlassian's signed invocation token, then scores the drawing with our own computer-vision engine. No LLM does the scoring." | "`rovo:agentConnector`: an assignable agent over A2A 1.0" |
| 6 | 1:05–1:35 | **Jump cut** (the wait is trimmed). The new comment appears. Scroll slowly: the "Synthetic data — Draft score for clinician review" banner, the per-element table (score, confidence, note), ⚠️ rows, the total **22/36 · 76% confidence**, and the link to the annotated drawing. Point at the status, now **Needs Clinician Review**. | "Seconds later, it posts a draft score for clinician review: 22 out of 36, 76% confident overall. Every element has a score, a confidence and a plain-English note, and warning flags mark the ones it's unsure about. It attached an annotated drawing, labelled the item, and moved it to Needs Clinician Review." | "Draft 22/36 · 76% confidence" → "⚠️ = low confidence: check first" → "(wait trimmed, ~20 s)" |
| 7 | 1:35–1:55 | Scroll to the **Constellate Review** panel: the Synthetic lozenge, the banner "Draft score for clinician review — you make the final decision", the score tiles, and the annotated drawing with the elements boxed and colour-coded. | "Now the clinician takes over. The Constellate Review panel puts the annotated drawing next to every element. Nothing is pre-accepted: the clinician has the final say." | "Constellate Review: Forge issue panel" |
| 8 | 1:55–2:15 | Find row **E08 "Small square (lower left)"**: agent 0.5. Click **Adjust** → choose **1** → type the reason "Square present, only position off". Watch **Your total (live)** update. | "Here I disagree with the agent on the small square. I adjust it from 0.5 to 1 and note why. My total updates live." | "Adjust E08: 0.5 → 1" |
| 9 | 2:15–2:25 | Click **Accept all remaining** → **Save review**. Show the success message and the new comment "Clinician review recorded: 17/18 elements accepted unchanged; final total 22.5/36", and the status **Scored**. | "I accept the rest and save. The review is recorded (17 of 18 elements accepted unchanged, final total 22.5) and the item moves to Scored." | "17/18 accepted unchanged · final 22.5/36 · Scored" |
| 10 | 2:25–2:50 | Open **Rovo Chat → Intake Coordinator**. Type: **"What's missing for SYN-0002?"** Let the answer appear (3/8 complete, teacher form missing, conflicts can't be compared yet, offers a reminder). Briefly show the "action used" chips if Rovo shows them. | "Intake takes time too. The Intake Coordinator is a Rovo agent built on reusable actions. For another synthetic child, it checks the case: three of eight items are done, the teacher form is missing, so parent and teacher ratings can't be compared yet. It offers to draft a reminder." | "`rovo:agent` Intake Coordinator" → "Reusable actions + `rovo:skill` constellate-case-intake" |
| 11 | 2:50–3:10 | Type: **"Generate the pre-assessment brief for SYN-0003."** Rovo asks to confirm the CREATE action → click **Confirm**. The answer links to the Confluence page. | "Back to SYN-0003. I ask for the pre-assessment brief. This is a create action, so Rovo asks me to confirm first." | "Action: generate-preassessment-brief (CREATE, user confirms)" |
| 12 | 3:10–3:25 | Open the Confluence page **"Pre-assessment brief — SYN-0003 (Synthetic)"**. Scroll: synthetic banner, referral summary, forms status, informant agreement, the **clinician-approved** complex-figure score of 22.5/36. Show the link back to the Jira case. | "It writes a Confluence brief, linked to the case: referral, forms, informant differences, and the clinician-approved score. Everything is ready before the child walks in. Every action is reusable, so any Rovo agent a practice builds can call it, including score-work-item." | "Confluence brief, linked to the Jira case" |
| 13 | 3:25–3:45 | Jira top nav → Apps → **Constellate — Scoring Agreement**. Show the KPI tiles (items scored, % elements accepted unchanged, mean adjustment, final − agent total, assignment → approval, rejection rate), then the per-element bar chart. Point at the "Synthetic seed" toggle. | "Trust has to be earned, so every clinician review is measured. This dashboard shows how often clinicians accept the agent's elements unchanged, how big the adjustments are, how fast items get approved, and which elements need the most correction." | "Agreement measured from real review records (incl. synthetic seed reviews)" |
| 14 | 3:45–4:05 | Full-screen eval card (static slide). | "We tested the engine on 30 held-out synthetic drawings, 540 element ratings. It agreed exactly on 82% of elements and was within one step on 95%. The total-score error averaged about one point out of 36. And it knows when it's unsure: average confidence was 0.83 when right and 0.61 when wrong. These are synthetic drawings. Clinical validation is next." | "81.9% exact · 95.2% within one step · MAE 1.02/36 · r = 0.980" → "Confidence 0.83 right vs 0.61 wrong" → "Synthetic drawings, not clinically validated" |
| 15 | 4:05–4:20 | Back to the founder on camera, or the title card with the logo and the Jira, JSM, Confluence and Rovo marks. | "Constellate is for pediatric neuropsych and behavioral-health teams. It's an AI teammate that does the first pass, shows its work and leaves every decision to the clinician, so kids get evaluated sooner. Constellate for Jira." | "Constellate for Jira: draft scores for clinician review" → "Built on Forge · Jira · JSM · Confluence · Rovo" |

**Total: 4:20.** If you run long, cut shot 3 to 4 s, or drop the Setup glimpse (shot 2). Don't cut shots 5–9; they are the hero flow.

### Eval card (shot 14) content

```
Engine evaluation: 30 held-out SYNTHETIC drawings · 540 element ratings
  Exact per-element agreement     81.9%
  Within one step                 95.2%
  Total-score MAE                 1.02 / 36
  Pearson r (totals)              0.980
  Mean confidence  right 0.83  ·  wrong 0.61
Synthetic data. Not clinically validated. Draft scores for clinician review.
```

---

## Recording checklist

### The day before
- [ ] The app is deployed to the environment you will record on, and installed on the Forge demo site with Jira, JSM and Confluence connected. Rovo is enabled.
- [ ] In **Rovo Chat → Browse agents**, both **Constellate Scoring Agent** and **Intake Coordinator** are enabled.
- [ ] The scoring service is up (`GET /healthz` returns ok) and always on, so there are no cold starts.
- [ ] Do one full dry run of shots 2–13. Note how long the agent takes, for the jump cut in shot 6.

### Reset to a clean state (just before recording)
1. Jira → Settings → Apps → **Constellate Setup** → **Remove demo data**.
2. Press **Load synthetic demo data** and wait for the progress bar to finish (about 1–2 minutes).
3. Check the **Synthetic cases** table:
   - SYN-0003 "Score: Complex Figure" is **unassigned**, with only the drawing attached.
   - SYN-0002 still has its teacher form open.
4. If a SYN-0003 brief page already exists in the Confluence CNST space from an earlier take, delete it. The action updates an existing page instead of creating it, which looks less clear on camera.
5. Open the **Scoring Agreement** page once, to make sure it loads with the seed records.

### Tabs to open beforehand (in this order)
1. Jira → **Constellate Setup** (scrolled to the Synthetic cases table)
2. Jira → the case **"Evaluation case — SYN-0003 (Synthetic)"**
3. Jira → **"Score: Complex Figure — SYN-0003"** (unassigned)
4. **Rovo Chat** with **Intake Coordinator** selected and a new, empty conversation
5. Confluence → **CNST space** (to show the new page arriving)
6. Jira → Apps → **Constellate — Scoring Agreement**
7. The eval card slide (shot 14)

### Hide personal info
- [ ] Use a browser profile with no bookmarks bar, extensions or other open tabs.
- [ ] Your Atlassian avatar and name show in the assignee, comment author and review fields. Either use a neutral demo account ("Demo Clinician") or blur them in editing.
- [ ] Hide the site URL if it contains a personal name, or blur the address bar.
- [ ] Turn off notifications (macOS Focus mode) and close Slack and email.
- [ ] Don't show `forge` CLI output, `.env` files, tunnel URLs or tokens.

### Captions and on-screen labels
- [ ] A persistent corner caption during shots 2–13: **"All data synthetic: no real children or records"**.
- [ ] Shot 5 caption names the module: **`rovo:agentConnector`: assignable agent over A2A**.
- [ ] Shot 10 caption names **`rovo:agent`** and the **reusable actions / `rovo:skill`**.
- [ ] Shot 6 caption marks the jump cut: "(wait trimmed, ~20 s)".
- [ ] Shot 14 says "Synthetic drawings, not clinically validated".
- [ ] Upload with YouTube auto-captions on, then fix any mis-heard words ("Rovo", "Forge", "Constellate").

### Before upload
- [ ] Runtime is under 4:30.
- [ ] Listen for the d-word; it must not be spoken or shown anywhere.
- [ ] Visibility is **Public** (not unlisted).
- [ ] Title: "Constellate for Jira: an assignable AI scoring agent for pediatric evaluation teams (Codegeist 2026)".
- [ ] Description: tagline, "All data synthetic", the install link and the repo link.
- [ ] Paste the link into `docs/SUBMISSION.md` and the Devpost form.
