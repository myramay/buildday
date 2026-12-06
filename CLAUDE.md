@AGENTS.md

# Constellate × Atlassian Codegeist 2026 — build rules (every agent reads this)

We are building **Constellate's Codegeist 2026 entry**: a Forge app (in `forge-app/`) on top of this repo, plus a hosted scoring service (in `scoring-service/`). Read `REPO_MAP.md`, `FORGE_NOTES.md` and `docs/contracts.md` before writing code. `docs/REQUIREMENTS_CHECKLIST.md` tracks every requirement.

## Hackathon requirements (Devpost rules; non-negotiable)
- Deadline: **Dec 22, 2026, 12:00 PT / 3:00pm EST**. Target: finish the build in one day.
- If time is short, protect this priority order:
  1. Assignable scoring agent + scoring service, end to end
  2. Clinician review panel
  3. Seed data + JUDGE_INSTRUCTIONS + installation link
  4. Agreement dashboard
  5. Submission docs
  6. Intake coordinator + Confluence brief
  7. Teamwork Graph
- Main tech requirement: a **Forge app** integrating Atlassian products. We use Jira + JSM + Confluence + Rovo.
- Category: **Apps for Specialized Industries**, giving healthcare experts the context to do their best work.
- **Bonus: Best Agents.** This needs a `rovo:agent`, a `rovo:agentConnector`, or reusable `rovo:skill`/action modules. We ship all three:
  - an assignable Scoring Agent via `rovo:agentConnector`
  - a `rovo:agent` Intake Coordinator
  - reusable `action` modules
- **Bonus: Teamwork Graph.** Only if feasible per the current docs; otherwise document why.
- Not targeted: the MCP bonus and the Marketplace bonus.
- **Do NOT call Forge LLM APIs** (they are billed, and there are no credits). Rovo does the agent reasoning; our own CV service does the scoring.
- The submission needs:
  - an installation link plus judge install/test instructions
  - a public YouTube demo video under 5 minutes
  - the category and bonuses identified, with supporting material
  - an explanation of how the app meets the tech requirement
  - the Devpost form text
- Judging is 20% each across five criteria. Optimize for every one:
  - **Technological Implementation:** real and non-trivial, not one hardcoded demo path.
  - **Design:** a coherent, clinical product.
  - **Impact:** a real problem and a real audience, solved visibly in the demo.
  - **Innovation.**
  - **Presentation.**

## Product
- **Audience:** pediatric neuropsych and behavioral-health clinicians. The founder did 49 customer interviews. Families wait months to years, and manual scoring is part of that bottleneck.
- **Hero feature:** a clinician assigns a "Score: Complex Figure" work item to the **Constellate Scoring Agent**. The agent then:
  - fetches the drawing attachment and calls `/score`
  - posts an explained **draft score for clinician review**: per-element scores, confidence, an annotated image and flags
  - sets the fields and moves the item to **Needs Clinician Review**
- The clinician then Accepts, Adjusts or Rejects each element in an issue panel, and the item moves to **Scored**.
- An agreement dashboard reports agent-vs-clinician agreement from real stored review records.
- **Supporting features:**
  - JSM "Evaluation referral" intake auto-creates child items
  - a Rovo "Intake Coordinator" agent with reusable actions
  - a "Generate pre-assessment brief" action that creates a Confluence page linked to the case

## Hard rules
- **Git:**
  - Never touch `main`. Work on `codegeist-forge` or `codegeist-forge-<workstream>` (git cannot nest refs under an existing branch) (one git worktree per subagent).
  - Commit often. Never force-push.
  - Never commit secrets: `.env*`, API tokens, Forge credentials, `SCORING_SHARED_SECRET`.
- **The `main` working tree has uncommitted user work.** Never `git add -A` or `git add .` at the repo root. Add only the paths you own.
- **Don't break the existing Next.js app.**
  - Put new code only in `forge-app/`, `scoring-service/`, `scripts/` and `docs/`.
  - Run `npm test && npm run build` at the repo root before merges.
- **Synthetic data only, labelled "Synthetic" in the UI.**
  - **Never use the word "diagnosis"** (or "diagnose" / "diagnostic"). Say "draft score for clinician review".
  - The clinician always has the final say.
- **No copyrighted test materials or proprietary scoring manuals.** The drawing task is a "Rey-Osterrieth-*style*" complex figure with **our own 18-element rubric in our own words** (`scoring-service/rubric.json`). Rating scales are configurable; demo only freely available scales.
- **Forge accuracy:**
  - Never guess a module, manifest key, CLI flag or API. Check `FORGE_NOTES.md` or the current docs at developer.atlassian.com/platform/forge.
  - Run `forge lint` after every manifest change.
  - Use **Node 24**: `export PATH=~/.nvm/versions/node/v24.23.0/bin:$PATH`. Forge does not support Node 26.
- **Only the lead edits `forge-app/manifest.yml` and `forge-app/src/shared/`.** Workstreams put their modules in `forge-app/manifest-parts/<workstream>.yml`.
- **Disk space on this machine is tight** (a few GB free).
  - Don't build Docker images locally.
  - Don't download large models.
  - Clean up temporary files.
- **Ask the founder only** for things that need their accounts, money or a judgment call. Batch the questions, then keep working.
