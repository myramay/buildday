# Devpost gallery: shot list

Devpost shows gallery images at **3:2**. Export every image at **1500×1000** PNG (or 3000×2000 for retina), and crop to 3:2. Don't stretch. The first image is the project thumbnail, so it must read at small size.

**Capture rules (every image)**
- Browser zoom 125%, bookmarks bar hidden, notifications off.
- A "Synthetic" label must be visible in every product screenshot.
- Blur the account name, avatar and site URL if they are personal.
- Never use the d-word in captions or on screen.

| # | Image | File | Status | Caption |
|---|---|---|---|---|
| 1 | **Agent comment with the annotated drawing.** "Score: Complex Figure — SYN-0003" after assignment: the 🧪 Synthetic banner, the draft total and confidence, the first rows of the per-element table, and the annotated drawing beside it (crop the drawing preview next to the comment). | `docs/assets/gallery-1-agent-draft.png` | **Lead captures from the live site** | Assign the drawing to the Constellate Scoring Agent (`rovo:agentConnector`). Seconds later: an explained draft score for clinician review, with every element boxed, scored and rated for confidence. Synthetic data. |
| 2 | **Review panel with "Check these first".** Constellate Review panel: the annotated drawing, the Check these first section, and E08 being adjusted. | `docs/assets/gallery-2-review-panel.png` | **Lead captures from the live site** | The clinician decides. Accept, Adjust or Reject each element; nothing is pre-accepted. "Check these first" points to the elements your clinicians usually adjust, plus low-confidence ones. It is guidance only and never changes a score. |
| 3 | **Architecture.** | `docs/assets/architecture-3x2.png` (1600×1067, padded for 3:2) | **Exists.** Also `architecture.png` (1600×900, 16:9) and the source `architecture.svg`. | One Forge app across Jira, JSM, Confluence and Rovo. An assignable agent calls our scoring service over A2A with a verified Forge Invocation Token. Our own OpenCV engine scores; no Forge LLM APIs. |
| 4 | **Agreement dashboard.** Constellate — Scoring Agreement: KPI tiles and the per-element "Accepted unchanged (%)" bar chart, with the Synthetic seed toggle visible. | `docs/assets/gallery-4-dashboard.png` | **Lead captures from the live site** | Trust is measured, not assumed. Every clinician review is stored and aggregated: agreement per element, adjustment size, time to approval and the hardest elements. |
| 5 | **Rovo Intake Coordinator chat.** Ask Rovo with the Intake Coordinator answering "What's missing for SYN-0002?" or "Which cases have parent–teacher conflicts?". | `docs/assets/gallery-5-intake-coordinator.png` | **Lead captures from the live site** | The Intake Coordinator (`rovo:agent`) runs on seven reusable actions, also packaged as a `rovo:skill`. Any Rovo agent can reuse them, including the scoring action. |
| 6 | **Confluence pre-assessment brief.** The page "Pre-assessment brief — SYN-000x (Synthetic)" with its synthetic banner, forms status and informant conflicts, and the link back to the Jira case. | `docs/assets/gallery-6-confluence-brief.png` | **Lead captures from the live site** | One confirmed action writes the pre-assessment brief to Confluence and links it to the case, so the clinician walks in prepared. |
| 7 | **Landing page.** | `docs/assets/site-desktop.png` | **Lead captures** (not in the repo yet). Crop to 3:2. | Constellate: helping pediatric evaluation teams spend their time on the child, not the scoring sheet. |

**Optional 8th image: the eval card.** Use the eval-card text from `docs/VIDEO_SCRIPT.md` (shot 8), set on a plain card.
- Caption: "On 30 held-out synthetic drawings: 81.9% exact per-element agreement, 95.2% within one step. Synthetic data, not clinically validated."
- Use it only with that caveat on the image itself.

**Order rationale.**
- Image 1 is the hero and the thumbnail: the annotated drawing is the most distinctive thing we have.
- Images 2–4 tell the human-in-the-loop and trust story, with the architecture explaining the tech.
- Images 5–6 cover the agent bonus breadth.
- Image 7 is the product framing.
