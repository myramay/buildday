# Clinician review panel and agreement dashboard (workstream C)

Forge UI Kit (`render: native`). Built against `docs/contracts.md` §4, §5 and §7.

| Piece | Where |
|---|---|
| Issue panel `constellate-review-panel` ("Constellate Review") | `forge-app/src/review/frontend/index.jsx` (resource `review-panel`) |
| Global page `constellate-dashboard` ("Constellate — Scoring Agreement") | `forge-app/src/dashboard/frontend/index.jsx` (resource `dashboard`) |
| Resolvers, functions `review-resolver` (panel) and `dashboard-resolver` (global page) | `forge-app/src/review/resolver.js`, exported as `reviewHandler` and `dashboardHandler` from `forge-app/src/review/index.js` |
| Pure logic: validation, record building, comment ADF | `forge-app/src/review/logic.js` |
| Pure dashboard aggregation and formatters | `forge-app/src/review/metrics.js` |
| Manifest part | `forge-app/manifest-parts/review.yml` |
| Tests | `forge-app/test/review-metrics.test.js`, `forge-app/test/review-history.test.js` ("Check these first" logic and the `getElementHistory` permission model, via module mocks). Run `cd forge-app && npm test`. On Node 24, `node --test <dir>/` treats the directory as a file. |

## Resolver API (`invoke` keys)

| Key | Payload | Returns |
|---|---|---|
| `getReviewState` | `{issueKey}` | `{ok, issue:{id,key,summary,status:{name,category},caseKey}, currentUser, isScoreItem, draft, annotatedImage:{status, dataUri?, attachmentId, filename, href}, existingReview}` |
| `saveReview` | `{issueKey, runId, decision:'rejected'\|'reviewed', comment?, elements:[{element_id, action, final_score, comment}]}` | `{ok, record, summary, transition:{attempted, ok, status, available, actor, error}, commentPosted}` |
| `getElementHistory` | `{issueKey}` | `{ok, generatedAt, thresholds:{minReviews:3, minChangedRate:0.25, lowConfidence:0.7}, history:{reviews, elements:{[element_id]:{element_id, name, reviewed, adjusted, rejected, changed, changedRate}}}}`. History over every stored review record except this work item's own (see contracts §5). |
| `getDashboard` (only on `dashboard-resolver`) | `{includeSeed}` (default `true`) | `{ok, generatedAt, metrics}`. The shape of `metrics` is documented in `metrics.js`. |

Errors come back as `{ok:false, error:{code, message, details?}}`, so the UI can always show a message. The resolver does not throw to the bridge.

### Trust and attribution
- **Issue key.** The issue key is taken only from `context.extension.issue.key`, which Forge signs. Without it (for example from a global page) the call is refused with `NO_ISSUE`; a different client key is refused with `ISSUE_MISMATCH`. The dashboard has its own resolver that exposes only `getDashboard`.
- **Reviewer.** `reviewerAccountId` is always `context.accountId`. Any reviewer value in the input is ignored, and a unit test covers this.
- **Reads** use `asApp`: the issue, the `constellate.draftScore` property and the attachment download.
- **Clinician actions** use `asUser`: the transition to `Scored` (via the shared `transitionToFirst` with `STATUS.scored`) and the summary comment.
  - There is no fallback to `asApp`: a permission denial (401/403, or no transition available to this user) is returned to the panel as `transition.error` / `transition.available` and shown to the clinician. The review record itself is still saved.
- **Review history (`getElementHistory`).** Same signed issue key (`NO_ISSUE` / `ISSUE_MISMATCH`) and a signed-in user (`NO_USER`). The work item is read **as the user** (`GET /rest/api/3/issue/{key}?fields=labels`); a 401/403 returns `FORBIDDEN` with no `asApp` fallback, so only people who can see the work item get the history. The aggregate comes from app storage (KVS `review:*`), the same records the dashboard reads; no new keys.
- **Stale drafts.** `saveReview` refuses with `STALE_DRAFT` when the panel's `runId` no longer matches the stored draft, because the agent re-ran while the clinician was reviewing.

### Validation (`logic.js`)
- **Scores** must be one of `SCORE_VALUES` (0, 0.5, 1, 2). Strings such as `"0.5"` are accepted.
- **Every element must be decided** unless `decision === 'rejected'`. `adjust` and `reject` need a final score, and unknown or duplicate elements are refused.
- **Accept** means final score = agent score.
- **Adjusting to the agent's own score** is normalised to `accept`, so it counts as agreement.
- **Decision** is derived on the server:
  - every element accepted → `accepted_unchanged`
  - otherwise → `accepted_with_adjustments`
  - the "Reject draft" button → `rejected`. Element actions are `reject` with `final_score: null`, and `finalTotal: null`.
- **Re-reviewing** overwrites `review:{issueId}` and increments `revision`.
- **Comments** are trimmed to 500 characters.

### Side effects of `saveReview`
1. `kvs.set('review:{issueId}', record)`.
2. If not rejected, the item transitions to `Scored`, falling back to `Done`. If no transition is available, the status is left alone. The panel names the transitions that are available, and the comment says the transition was skipped.
3. An ADF comment is posted:
   - a `note` panel with "🧪 " + `SYNTHETIC_BANNER`
   - the bold summary line, for example "Clinician review recorded: 16/18 elements accepted unchanged; final total 30/36."
   - a bullet list of the adjusted or rejected elements, with agent → final scores and reasons
   - a footer: agent total · rubric · run · revision

## Panel screens and states

| State | What the clinician sees |
|---|---|
| Loading | A centred large `Spinner` ("Loading draft score"). |
| Load error | An error `SectionMessage` with the message and a "Try again" button. |
| Not a score item (no `constellate-score-cfig` label) | An information `SectionMessage`: the panel only applies to "Score: Complex Figure" items. |
| Score item, no draft | The header lozenges, plus an `EmptyState` "No draft score yet": attach the drawing (PNG/JPEG) and assign the item to "Constellate Scoring Agent". There is a Refresh button. |
| Draft, not yet reviewed | The review form (below). |
| Already reviewed (same `runId`) | A read-only summary: who reviewed it (`User`) and when, revision, score tiles (agent total, final total, agreement x/18, decision lozenge), a table of changed elements with reasons, the annotated image, and a **Revise review** button that re-opens the form pre-filled. |
| Reviewed, but the agent re-ran since | An information message, then a fresh form for the new draft. |
| After saving | A success `SectionMessage` with the summary and "Moved to Scored". It turns into a warning when the transition was unavailable or the comment failed. The panel then shows the read-only summary. |

### Review form layout (top to bottom)
1. **Header.** A bold `Synthetic` lozenge, the status lozenge (colour from the status category), a `Synthetic seed` lozenge for seeded drafts, and "Drafted {time} · rubric ccf-1.0".
2. **Banner.** A `SectionMessage` titled "Draft score for clinician review — you make the final decision".
3. **Draft summary card.**
   - Agent draft total, with overall confidence.
   - **Your total (live)**, with "n of 18 elements decided". It updates on every click.
   - Overall agent confidence as a number and a `ProgressBar` (a `low` lozenge below 70%).
   - A `ProgressBar` of elements decided (turns `success` when all are decided).
4. **Check these first** ("Where your clinicians usually adjust the agent"). A highlighted box with a `Badge` count and one row per flagged element: id lozenge, name, and the reasons, e.g. "Clinicians adjusted this in 2 of 5 past reviews" (or "adjusted or rejected" when rejections occurred) and/or "Low agent confidence (61%)". Flagging rule: history `reviewed ≥ 3` and adjust/reject share `≥ 25%`, or agent confidence `< 0.7`; sorted by number of reasons, then highest share, then lowest confidence. History is loaded with a separate `getElementHistory` call after the panel renders; while it loads, or if it fails (permission, network), the box shows only confidence reasons and says history is unavailable. The flagged rows also get a `Check first` lozenge in the table. **Guidance only:** it never changes decisions, defaults, `Accept all remaining`, or the save payload.
5. **Annotated drawing.** The image sits in a bordered frame, with a caption telling the clinician to compare it against the original attachment.
6. **Flags from the agent.** Each flag has a lozenge and a message.
7. **Per-element review** (in a card). A `DynamicTable` with 18 rows and these columns:
   - Element (name + id, plus a `Check first` lozenge on flagged rows)
   - Agent (score / 2)
   - Confidence: a lozenge that is green when ≥ 80%, neutral at 60–80%, and amber "52% · low" when < 60%
   - Agent note
   - Your decision: an Accept / Adjust / Reject `ButtonGroup`, with the selected choice shown by `isSelected`
   - Final score: the agent score for Accept. For Adjust or Reject it shows a compact `Select` (0–2 with rubric meaning; marked invalid until chosen, and required for Reject) plus an optional reason `Textfield`.

   Undecided rows with low confidence use `isHighlighted`, and a warning message above the table counts them. **Accept all remaining** accepts only the undecided rows; elements already decided are never overwritten.
8. **Footer.**
   - Helper text: how many elements are left, or which scores are missing.
   - **Reject draft**: opens a confirmation `Modal` with an optional reason; the status is not changed.
   - **Save review**: a primary `LoadingButton`, disabled until every element is decided.

## Dashboard
- **Header.** "Scoring agreement" with a `Synthetic data` lozenge, and a one-line explanation that ends "The clinician's decision is always final."
- **Toggle.** "Include synthetic seed records" is on by default, so the judges' seeded data is visible. When it is off, the page shows how many records are hidden. There is also a Refresh button and an "Updated …" timestamp.
- **Hero.** The header, toggle and refresh sit in a sunken, rounded hero box; the title is `xxlarge`.
- **KPI tiles** (raised cards). Primary row:
  - Elements accepted unchanged (with a `ProgressBar`)
  - Items scored (agent runs · synthetic seed)
  - Mean |adjustment|
  - Final − agent total (signed mean)
  - Secondary row (smaller tiles): Assignment → approval (average turnaround), Draft rejection rate
- **Tabs** (`Tabs id="agreement-tabs"`): Overview · By element · Recent reviews.
- **Overview tab.**
  - **Clinician decisions.** A `DonutChart` of accepted unchanged / adjusted / draft rejected (`metrics.decisionCounts`; zero slices are dropped).
  - **Elements clinicians adjust most.** A `HorizontalBarChart` of the top 10 elements by share of reviews where the clinician adjusted or rejected the element (`metrics.adjustedMost`), with a `Badge` and lozenges for the elements that meet the panel's "Check these first" history threshold (`checkFirst`).
- **By element tab.**
  - **Agreement by rubric element.** A `BarChart` of % accepted unchanged for E01–E18.
  - **Hardest elements.** A table of the top 5 by lowest % unchanged, with ties broken by higher mean |adj|.
- **Recent reviews tab.** A table of the latest 20 reviews, 10 per page:
  - issue link (`/browse/KEY`)
  - time
  - decision lozenge
  - unchanged x/18
  - agent and final totals
  - a source lozenge: `Synthetic seed` or `Agent run`
- **Empty state.** "No clinician reviews yet". When only seed records exist and the toggle hides them, it says so.
- **Metric definitions** (in `metrics.js`):
  - Element-level stats (% unchanged, mean |adj|) use only drafts that were **not** rejected. Rejected drafts are counted in the rejection rate instead.
  - Turnaround is `reviewedAt − assignedAt` over records that have both values.
  - Metrics with no data show "—", never a misleading 0.
- **Reading records.** The resolver reads every `review:` key with `kvs.query().where('key', WhereConditions.beginsWith('review:')).limit(100)` and follows `nextCursor`, up to 100 pages. Invalid records are skipped.

## Design decisions
- **Clinical, quiet palette.**
  - Lozenges carry the status colour: green for agreement, blue for in progress or adjusted, red for rejected, amber for "check first" / low confidence, and purple (`discovery`) for anything synthetic. Beyond lozenges, colour appears only in charts, progress bars and the subtle yellow "Check these first" box.
  - The "Reject draft" button uses the default appearance, so the only strong action on the page is "Save review".
- **The clinician has the final say.**
  - Nothing is pre-accepted.
  - "Save review" stays disabled until all 18 elements have an explicit decision. "Accept all remaining" is a deliberate shortcut.
  - The banner, the comment and the dashboard copy all state that the clinician decides.
- **Wording.** The UI always says "draft score for clinician review". It never uses the d-word that the build rules ban; the test greps the ADF for it.
- **Synthetic labelling** appears in the panel header, the banner, the comment panel and the dashboard header, plus per-record `Synthetic seed` badges.

## Visual design
- UI Kit has no CSS, so the polish comes from `Box` + `xcss` with design tokens only: raised cards (`elevation.surface.raised`, `color.border`, `radius.large`, `elevation.shadow.raised`, `space.300` padding), sunken stat tiles (`elevation.surface.sunken`, `radius.medium`), a sunken hero header on the dashboard and setup page, and a yellow accent box for "Check these first" (`color.background.accent.yellow.subtlest`, `color.border.accent.yellow`).
- **Radius tokens.** The installed `@atlaskit/forge-react-types` only accepts `radius.*` tokens for `borderRadius` (`radius.xsmall` … `radius.full`); the old `border.radius` token used before this redesign is not in its token map. The xcss docs example uses `radius.small`.
- Every page keeps a visible `Synthetic` lozenge; the setup page adds a required-steps `ProgressBar` (project, statuses, demo data) and a state lozenge on each step card.

## UI Kit findings
- **`Image`.**
  - The documented `src` is a "remote URL … or a reference to a local import". Remote URLs need `permissions.external.images`.
  - The docs do not mention `data:` URIs. The community reports that base64 PNG/GIF `data:` URIs render with no manifest permission, and that Atlassian is "not intentionally blocking base64 encoded images" (community.developer.atlassian.com/t/using-a-data-uri-in-forge/78063). `external.images: 'data:'` fails lint.
  - Jira attachment URLs need auth, which `<img>` in the UI Kit host cannot send.
  - **Approach:** the resolver downloads the annotated attachment (`GET /rest/api/3/attachment/content/{id}?redirect=false` as app, falling back to no query param) and returns a `data:image/png;base64,…` URI, capped at 3.5 MB to stay under the 5 MB function payload.
  - If the image is missing, too large or fails to load, the panel shows a warning `SectionMessage` with a relative link to `/rest/api/3/attachment/content/{id}`, which opens with the user's own Jira session.
  - **To verify on the dev site.** If `data:` is blocked there, the fallback is a small Custom UI resource for the image only, embedded with the UI Kit `Frame` component. It would need its own `content` CSP; this is not built yet.
- **`DynamicTable`.** Cell `content` is typed `ReactNode | string`. The docs only show `Link` in a cell; we put `ButtonGroup`, `Select` and `Textfield` in cells. Verify this on the dev site. The fallback is to replace the table rows with `Inline`/`Box` rows using the same cells.
- **Prop names** were checked against the installed `@atlaskit/forge-react-types` (with `@forge/react` 12.6.0):
  - `Button`: `appearance` default|primary|subtle|warning|danger|discovery; `spacing` compact; `isSelected`; `iconBefore`.
  - `Lozenge`: `appearance`, including `discovery` and `moved`.
  - `Select`: `options`, `value` (option object), `onChange(option)`, `spacing`, `isInvalid`.
  - `Textfield`: `isCompact`.
  - `Toggle`: `isChecked`, `onChange`, `id`.
  - `Label`: `labelFor`.
  - `BarChart`: `data`, `xAccessor`, `yAccessor`, `height`, `title`, `hideMenu`.
  - `EmptyState`: `header`, `description`, `primaryAction`.
  - `Modal`/`ModalTransition`/`ModalHeader`/`ModalTitle(appearance)`/`ModalBody`/`ModalFooter`.
  - `LoadingButton`: `isLoading`.
  - `Image`: `src`, `alt`, `width`.
  - `User`: `accountId`.
  - `Text`: `size`, `weight`, `color`.
  - `Heading`: `size`, `as`.
  - Added in the redesign (checked against the d.ts and the component docs): `ProgressBar` (`value` 0–1, `appearance` default|success|inverse, `ariaLabel`); `Badge` (`appearance`, `max`; numbers only); `Tabs` (`id`, required) / `TabList` / `Tab` (string child) / `TabPanel`; `DonutChart` (`data`, `colorAccessor`, `labelAccessor`, `valueAccessor`, `height`, `hideMenu`, `showBorder`); `HorizontalBarChart` (`data`, `xAccessor` = category, `yAccessor` = value, `height`, `title`, `hideMenu`, `showBorder`); `BarChart` `showBorder`; `Inline`/`Stack` `spread`, `shouldWrap`, `alignBlock`.
- `forge lint` (CLI 16.0.0) passed with the part merged in. Its only notice was the expected major-version approval for the scope change.
