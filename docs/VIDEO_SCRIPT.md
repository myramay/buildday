# Constellate for Jira: demo video script

**Target 3:30 · hard max 4:30** (Devpost limit is 5:00).

- **One story:** one synthetic child, **SYN-0003**, from "assign the scoring" to a clinician-approved score, then a quick look at intake.
- **One signature visual:** the **annotated drawing** (every element boxed and colour-coded). It is the first frame, the hero shot and the YouTube thumbnail.
- **One memorable moment:** two on-screen stopwatches, manual scoring vs agent draft + clinician review. **Use only times you measured live.** Never estimate or round in the agent's favour.
- **Wording:** say "draft score for clinician review" and "the clinician has the final say". Never use the d-word (banned in CLAUDE.md) in any form, spoken or on screen. Say "synthetic" out loud at least twice.
- **Persistent corner caption** for every product shot: **"All data synthetic: no real children or records"**.
- **Best Agents, said out loud and captioned:** the assignable agent is a **`rovo:agentConnector`**, the Intake Coordinator is a **`rovo:agent`**, and both run on **reusable actions** (packaged as a `rovo:skill`).

Numbers in the voiceover come from `docs/SUBMISSION.md` (live run: draft 22/36 at 76% confidence; E08 adjusted 0.5 → 1; 17/18 accepted unchanged; final 22.5/36. Held-out synthetic eval: 81.9% exact, 95.2% within one step). If your recording shows different live numbers, **say the numbers on screen**, not these.

---

## Shot list

### 1 · 0:00–0:10 · Cold open (hook)

- **On screen:** black, then the annotated drawing fades in full-bleed, dimmed to ~40%. White text, one line at a time, timed to the voice. Small citation bottom-left: *Braddock et al., 2024*. Founder's face in a small circle bottom-right is optional.
- **Voiceover (founder):** "I waited two years for a neuropsychological evaluation as a kid. For autism evaluations alone, the wait commonly exceeds a year."
- **Caption:** "For autism evaluations alone, the wait commonly exceeds a year." (Braddock et al., 2024)
- **Click path:** none (edited card). Hard cut on the last word.

### 2 · 0:10–0:20 · Assign the agent

- **On screen:** Jira work item **"Score: Complex Figure — SYN-0003"**, synthetic drawing attached, unassigned. Cursor goes straight to the **Agents** button next to the status → **Constellate Scoring Agent**. Stopwatch **B ("Agent + clinician")** appears top-right and starts on the click.
- **Voiceover:** "So I built a teammate you can hand the scoring to. I assign this drawing to the Constellate Scoring Agent, just like a colleague."
- **Caption:** "`rovo:agentConnector`: an assignable agent (A2A)"
- **Click path:** CNST project → "Score: Complex Figure — SYN-0003" → **Agents** button next to the status (**not** the Assignee field) → **Constellate Scoring Agent**.

### 3 · 0:20–0:45 · The stopwatch split screen

- **On screen:** split screen.
  - **Left, "Manual":** overhead camera of the founder scoring the **same synthetic drawing** by hand, element by element, against our own 18-element rubric (printed from `scoring-service/rubric.json`). Stopwatch **A** in the corner. Speed the footage up, but the stopwatch shows **real elapsed time**.
  - **Right, "Agent":** the work item, with stopwatch B still running.
- **Voiceover:** "On the left, I'm scoring the same drawing by hand: 18 elements, each one present, shaped right, in the right place. On the right, the agent verifies Atlassian's signed token, downloads the drawing and scores it with our own computer-vision engine. No LLM does the scoring."
- **Captions:** "Manual: [FOUNDER: record actual time] (sped up, real clock)" · "Our own Rey-Osterrieth-style figure and 18-element rubric" · "One synthetic drawing, timed once by the founder"
- **Click path:** none. Record the left side separately (see the checklist).

### 4 · 0:45–1:10 · The annotated drawing (signature shot)

- **On screen:**
  1. The agent's comment arrives: the "🧪 Synthetic data — Draft score for clinician review" panel, the heading with the total and the confidence, and the per-element table with ⚠️ rows.
  2. Status now **Needs Clinician Review**.
  3. Click the `constellate-annotated-….png` link: the annotated drawing fills the screen. Slow zoom onto two boxes, one green (high confidence) and one flagged.
- **Voiceover:** "Seconds later: a draft score for clinician review. Twenty-two out of thirty-six, seventy-six percent confident. Every element is boxed on the drawing, with a score, a confidence and a plain-English note, and the ones it's unsure about are flagged. Then it hands the item back for review."
- **Captions:** "Draft 22/36 · 76% confidence" · "⚠️ = low confidence: check first" · "Agent time: [FOUNDER: record actual time]"
- **Click path:** stay on the work item → scroll to Activity → Comments → click the annotated-image link in the comment (or the attachment thumbnail).

### 5 · 1:10–1:55 · The clinician decides (review panel + "Check these first")

- **On screen:**
  1. **View app actions** (apps icon) → **Constellate Review**. The panel shows: the Synthetic lozenge, the "you make the final decision" banner, the annotated drawing beside the 18-row table, and nothing pre-accepted.
  2. Hover the **Check these first** section. It lists the elements your clinicians usually adjust, based on stored review history, plus this draft's low-confidence elements.
  3. On row **E08 "Small square (lower left)"** (agent 0.5): **Adjust** → **1** → reason "Square present, only position off". The live total updates.
  4. Accept the remaining elements → **Save review**. Show the confirmation comment "Clinician review recorded: 17/18 elements accepted unchanged; final total 22.5/36" and the status **Scored**. **Stopwatch B stops on Save.**
- **Voiceover:** "Now the clinician takes over. The review panel puts the drawing next to every element, and nothing is pre-accepted. 'Check these first' points me to the elements our clinicians usually adjust, plus the ones the agent is unsure about. It's guidance only; it never changes a score. I adjust the small square from a half to one, accept the rest, and save. Seventeen of eighteen accepted unchanged. The clinician has the final say."
- **Captions:** "Constellate Review: Forge issue panel (UI Kit)" · "Check these first = your team's review history + low confidence. Guidance only." · "17/18 accepted unchanged · final 22.5/36 · Scored"
- **Click path:** work item → **View app actions** (apps icon) → **Constellate Review** → E08 **Adjust** → **1** → type the reason → accept the remaining elements → **Save review**.

### 6 · 1:55–2:05 · Stopwatch result card

- **On screen:** static card, both stopwatches side by side.
  - **Manual scoring:** [FOUNDER: record actual time]
  - **Agent draft + clinician review:** [FOUNDER: record actual time]
  - Small print: "One synthetic drawing, timed once by the founder. Not a study."
- **Voiceover:** "[FOUNDER: read your two real times]. Same drawing, same rubric, and the clinician still made every call."
- **Rule:** if the agent path is **not** faster in your recording, drop this card and shot 3's stopwatch claims. Don't re-time until it wins.

### 7 · 2:05–2:30 · Agreement dashboard

- **On screen:** the **Constellate — Scoring Agreement** page.
  1. KPI tiles: items scored, % of elements accepted unchanged, mean |adjustment|, final − agent total, assignment → approval time, draft rejection rate.
  2. Scroll to the **Accepted unchanged (%)** per-element bar chart.
  3. Scroll to **Hardest elements**.
  4. Point at the **Synthetic seed** badge and toggle.
- **Voiceover:** "Trust should be earned, not assumed. Every review is stored, so the practice sees how often clinicians accept the agent's elements unchanged, how big the corrections are, how fast items get approved, and which elements need the most correcting. That same history powers 'Check these first'."
- **Caption:** "Computed from stored clinician review records (synthetic seed reviews badged)"
- **Click path:** Jira left sidebar → **Apps** → **Constellate — Scoring Agreement**.

### 8 · 2:30–2:38 · Eval card

- **On screen:** static card (content below).
- **Voiceover:** "On thirty held-out synthetic drawings, it matched exactly on 81.9 percent of elements and was within one step on 95. And it knows when it's unsure."
- **Caption:** "Synthetic drawings. Not clinically validated."

### 9 · 2:38–3:03 · Intake Coordinator + Confluence brief (brief)

- **On screen:**
  1. **Ask Rovo** → **Intake Coordinator**. Type **"What's missing for SYN-0002?"** The answer: the teacher form is missing, and it offers to draft a reminder.
  2. Type **"Generate the pre-assessment brief for SYN-0003"** → **Confirm**.
  3. Cut to the Confluence page "Pre-assessment brief — SYN-0003 (Synthetic)" and scroll once.
- **Voiceover:** "Intake takes time too. The Intake Coordinator is a Rovo agent built on reusable actions. It tells me what's missing for another synthetic child, then writes the pre-assessment brief to Confluence, linked to the case. Those actions are reusable: any Rovo agent a practice builds can call them, including the scoring action."
- **Captions:** "`rovo:agent` Intake Coordinator" · "7 reusable actions + `rovo:skill`" · "CREATE action: the user confirms"
- **Click path:** **Ask Rovo** (top right) → change agent → **Intake Coordinator** → type the question → after the second prompt press **Confirm** → open the page link from the answer (or from the case's links).

### 10 · 3:03–3:13 · OPTIONAL: clinician clip

- [FOUNDER: optional clinician clip/quote — only use with their written permission]
- **On screen:** the clinician on camera, or a quote card with their name and role **only if they agreed in writing** to both.
- If unused, cut the slot. The video ends at 3:20.

### 11 · 3:13–3:30 · Close

- **On screen:** the annotated drawing again, slightly zoomed, then the title card: "Constellate for Jira" · "Built on Forge · Jira · JSM · Confluence · Rovo" · the install link (short text: "Install link in the description").
- **Voiceover:** "Constellate drafts. The clinician decides. Everything you saw is synthetic data, and the install link is in the description. Assign the scoring. Keep the judgment."
- **Captions:** "Draft scores for clinician review · All data synthetic" · end card: **"Assign the scoring. Keep the judgment."**

**Total: 3:30 with the clinician clip, 3:20 without.** If you run long, trim shot 9 first (drop the "What's missing" question), then shot 8. Never cut shots 2, 4 or 5: they are the hero flow.

### Eval card (shot 8)

```
Engine evaluation: 30 held-out SYNTHETIC drawings · 540 element ratings
  Exact per-element agreement     81.9%
  Within one step                 95.2%
  Total-score MAE                 1.02 / 36
  Mean confidence  right 0.83  ·  wrong 0.61
Synthetic data. Not clinically validated. Draft scores for clinician review.
```

---

## Pre-recording checklist

### The day before
- [ ] The app is installed on the demo site with Jira, JSM and Confluence. Rovo is enabled.
- [ ] Both agents are enabled: **Agents → See all agents** → search "Constellate" → open each → **Start session**.
- [ ] The scoring service is up (`GET /healthz` returns ok) and always on, so there are no cold starts.
- [ ] **Record the manual-scoring clip (shot 3, left).**
  - Print one SYN-0003-style synthetic drawing and the 18-element rubric.
  - Start a visible stopwatch, score every element on paper and add up the total. Stop the watch when the total is written.
  - Write the time down. That is the only manual time you may use.
- [ ] Do one full dry run of shots 2–9. Time stopwatch B (Agents click → **Save review**) live, and write that down too.
- [ ] Export the annotated drawing (the `constellate-annotated-….png` attachment) for shot 1, the close and the thumbnail.

### Reset the demo (just before recording)
1. Jira → **Settings (gear) → Apps → Constellate Setup** → **Remove demo data**.
2. Press **Load synthetic demo data** and wait for the progress bar (about 1–2 minutes).
3. Check the **Synthetic cases** table:
   - SYN-0003 "Score: Complex Figure" is **unassigned**, with only the drawing attached.
   - SYN-0002 still has its teacher form open.
4. Delete any SYN-0003 brief page left in the Confluence CNST space from an earlier take. The action updates an existing page instead of creating one, which reads less clearly on camera.
5. Open **Constellate — Scoring Agreement** once, to make sure it loads with the seed records.

### Screen setup
- [ ] Browser zoom **125%**, window 1920×1080.
- [ ] Bookmarks bar hidden; clean browser profile with no extensions or other tabs.
- [ ] Notifications off (macOS Focus), Slack and email closed.
- [ ] **Synthetic** labels visible in every product shot: the Synthetic lozenge in the panel, "(Synthetic)" in case and page titles, and the 🧪 banner in the comment.
- [ ] Use a neutral demo account ("Demo Clinician"), or blur your name and avatar. Blur the site URL if it contains a personal name.
- [ ] Never show `forge` CLI output, `.env` files, tunnel URLs or tokens.

### Tabs to open, in order
1. Jira → **"Score: Complex Figure — SYN-0003"** (unassigned)
2. **Ask Rovo** with **Intake Coordinator** selected, in an empty conversation
3. Confluence → **CNST space**
4. Jira → **Constellate — Scoring Agreement**

---

## Recording and upload tips

- **Record:** voiceover separately in a quiet room, then lay it over the screen takes. Trim waits with a visible "(wait trimmed)" caption. Stopwatch B must keep showing real elapsed time across any trim.
- **First frame and thumbnail:** the annotated drawing.
  - Thumbnail: the annotated drawing (1280×720) with three words in large type: **"Assign the scoring."**, plus a small "Synthetic data" tag.
  - Make sure the thumbnail never implies a clinical result.
- **Visibility:** **Public** (not unlisted or private).
- **Title:** "Constellate for Jira: assign the scoring, keep the judgment | Codegeist 2026"
- **Description:**
  ```
  An assignable AI teammate in Jira that drafts explained complex-figure scores for pediatric evaluation teams. The clinician always has the final say.
  All data in this video is synthetic: no real children or records.

  Built on Atlassian Forge: Jira, Jira Service Management, Confluence and Rovo
  (rovo:agentConnector assignable agent, rovo:agent Intake Coordinator, reusable actions).

  Install: <paste the full link from docs/INSTALL_LINK.txt>
  Code: https://github.com/myramay/buildday/tree/codegeist-forge

  0:00 Why this matters
  0:10 Assign the scoring agent
  0:20 Manual vs agent, timed
  0:45 The annotated draft
  1:10 Clinician review + Check these first
  1:55 The stopwatch result
  2:05 Agreement dashboard
  2:30 Synthetic evaluation
  2:38 Intake Coordinator + Confluence brief
  3:13 Close
  ```
  Adjust the chapter times to the final cut. The first chapter must be 0:00, and YouTube needs at least three chapters of 10 s or more.
- **Captions:** upload with auto-captions on, then fix "Rovo", "Forge", "Constellate" and "SYN".
- **Before you publish:**
  - [ ] Runtime under 4:30.
  - [ ] Listen for the d-word; it must not appear anywhere.
  - [ ] Every stopwatch time is a real measured time, and every [FOUNDER] placeholder is resolved or cut.
  - [ ] The clinician clip has written permission, or it is cut.
  - [ ] Paste the YouTube link into `docs/SUBMISSION.md` (`{{YOUTUBE_LINK}}`) and the Devpost form.
