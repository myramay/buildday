// Seed plan — PURE logic (no Forge imports) so it can be unit tested with node:test.
//
// The synthetic demo data lives in ./generated/seed-data.js (built by scripts/build-seed-data.py).
// This module turns that data into:
//   * a list of small "steps" the Setup page runs one by one (each Forge invocation has a 25 s limit),
//   * the Jira payloads (issue fields, ADF descriptions, issue properties) for each case,
//   * the constellate.draftScore issue property for precomputed drafts (source "seed"),
//   * the review record (docs/contracts.md §5) the synthetic clinician "saved" for completed cases.
//
// Everything produced here is labelled Synthetic and uses pseudonymous SYN- references only.

import { getScale } from '../intake/scales.js';
import {
  LABELS,
  CHILD_ITEMS,
  PROPS,
  STATUS,
  RUBRIC_VERSION,
  MAX_TOTAL,
  DECISIONS,
  ANNOTATED_PREFIX,
} from '../shared/constants.js';

// ---------------------------------------------------------------------------------------------
// Stage definitions
// ---------------------------------------------------------------------------------------------

/** Status name candidates (first available transition wins; see shared/jira.js transitionToFirst). */
export const DONE = ['Done'];

/**
 * What each demo stage looks like in Jira.
 *   caseStatus      — target status list for the case issue (null = leave in the initial status)
 *   children.<kind> — target status list for that child item (null = leave as is)
 *   drawing         — attach the synthetic drawing to the "Score: Complex Figure" item
 *   draft           — attach the annotated image + write constellate.draftScore (source "seed")
 *   review          — write a review record to KVS (synthetic clinician decision) and move to Scored
 */
export const STAGES = {
  new_referral: {
    title: 'New referral just received',
    caseStatus: null,
    children: { parentForm: null, teacherForm: null, scoreCfig: null, report: null },
    drawing: false,
    draft: false,
    review: false,
  },
  missing_teacher_form: {
    title: 'Waiting on the teacher rating scale',
    caseStatus: STATUS.inProgress,
    children: { parentForm: DONE, teacherForm: null, scoreCfig: null, report: null },
    drawing: false,
    draft: false,
    review: false,
  },
  scoring_pending: {
    title: 'Drawing attached — ready to assign to the Constellate Scoring Agent',
    caseStatus: STATUS.inProgress,
    children: { parentForm: DONE, teacherForm: DONE, scoreCfig: null, report: null },
    drawing: true,
    draft: false,
    review: false,
  },
  needs_review: {
    title: 'Draft score waiting for clinician review',
    caseStatus: STATUS.inProgress,
    children: { parentForm: DONE, teacherForm: DONE, scoreCfig: STATUS.needsReview, report: null },
    drawing: true,
    draft: true,
    review: false,
  },
  complete: {
    title: 'Clinician review complete',
    caseStatus: STATUS.inProgress,
    children: { parentForm: DONE, teacherForm: DONE, scoreCfig: STATUS.scored, report: null },
    drawing: true,
    draft: true,
    review: true,
  },
};

/** The two phases each case is seeded in. Each phase is one Forge invocation (<25 s). */
export const PHASES = ['create', 'finish'];

/** Words we must never write anywhere (docs/contracts.md, CLAUDE.md). */
const BANNED = /\bdiagnos(is|es|e|ed|ing|tic|tics)\b/i;

export function containsBannedWord(text) {
  return BANNED.test(String(text ?? ''));
}

// ---------------------------------------------------------------------------------------------
// Validation + step list
// ---------------------------------------------------------------------------------------------

/** Returns a list of human-readable problems with the generated seed data (empty = OK). */
export function validateSeedData(data) {
  const errors = [];
  if (!data || !Array.isArray(data.cases)) return ['seed data has no cases array'];
  const refs = new Set();
  data.cases.forEach((c, i) => {
    const where = `case ${i + 1} (${c.childRef})`;
    if (!/^SYN-\d{4}$/.test(c.childRef || '')) errors.push(`${where}: childRef must look like SYN-0000`);
    if (refs.has(c.childRef)) errors.push(`${where}: duplicate childRef`);
    refs.add(c.childRef);
    const stage = STAGES[c.stage];
    if (!stage) {
      errors.push(`${where}: unknown stage ${c.stage}`);
      return;
    }
    if (stage.drawing && !c.drawing?.pngBase64) errors.push(`${where}: stage ${c.stage} needs a drawing`);
    if (stage.draft && !c.draft?.score?.per_element?.length) errors.push(`${where}: stage ${c.stage} needs a draft`);
    if (stage.review && !c.drawing?.groundTruth?.per_element?.length)
      errors.push(`${where}: stage ${c.stage} needs ground truth for the synthetic clinician`);
    if (c.draft?.score && 'annotated_image' in c.draft.score)
      errors.push(`${where}: draft score must not embed annotated_image`);
    if (containsBannedWord(JSON.stringify({ ...c, drawing: null, draft: null })))
      errors.push(`${where}: contains a banned word`);
  });
  return errors;
}

/**
 * The ordered list of steps the Setup page runs. Each step is { index, caseIndex, phase, childRef, stage }.
 * The UI calls the `seedStep` resolver once per entry, so no single invocation does too much work.
 */
export function buildSeedSteps(data) {
  const steps = [];
  data.cases.forEach((c, caseIndex) => {
    for (const phase of PHASES) {
      steps.push({ index: steps.length, caseIndex, phase, childRef: c.childRef, stage: c.stage });
    }
  });
  return steps;
}

// ---------------------------------------------------------------------------------------------
// ADF helpers (Atlassian Document Format — Jira descriptions and comments)
// ---------------------------------------------------------------------------------------------

export const adfText = (text, marks) => (marks ? { type: 'text', text, marks } : { type: 'text', text });
export const adfParagraph = (...parts) => ({
  type: 'paragraph',
  content: parts.map((p) => (typeof p === 'string' ? adfText(p) : p)),
});
export const adfPanel = (panelType, ...paragraphs) => ({
  type: 'panel',
  attrs: { panelType },
  content: paragraphs.map((p) => (typeof p === 'string' ? adfParagraph(p) : p)),
});
export const adfHeading = (level, text) => ({ type: 'heading', attrs: { level }, content: [adfText(text)] });
export const adfBullets = (items) => ({
  type: 'bulletList',
  content: items.map((t) => ({ type: 'listItem', content: [adfParagraph(t)] })),
});
export const adfDoc = (...content) => ({ type: 'doc', version: 1, content });

const SYNTHETIC_PANEL = adfPanel(
  'note',
  '🧪 Synthetic demo data — pseudonymous reference only, no real person. Created by Constellate Setup.'
);

function ratingSummaryLines(label, ratings) {
  if (!ratings) return [`${label}: not received yet.`];
  const scale = getScale(ratings.scale);
  const labelOf = (id) => scale?.domains.find((d) => d.id === id)?.label || id;
  return Object.entries(ratings.domainScores || {}).map(
    ([domain, v]) => `${label} — ${labelOf(domain)}: ${Number(v).toFixed(2)} (mean of 0–3 items, ${scale?.name || ratings.scale})`
  );
}

// ---------------------------------------------------------------------------------------------
// Case + child items
// ---------------------------------------------------------------------------------------------

/** The constellate.case issue property (docs/contracts.md §4) for a seeded case. */
export function buildCaseProperty(c, ratingScaleId) {
  return {
    schema: 1,
    childRef: c.childRef,
    ageYears: c.ageYears,
    grade: c.grade,
    referralReason: c.referralReason,
    referralSource: c.referralSource,
    parentFormStatus: c.parentFormStatus,
    teacherFormStatus: c.teacherFormStatus,
    parentRatings: c.parentRatings || null,
    teacherRatings: c.teacherRatings || null,
    ratingScale: ratingScaleId || c.parentRatings?.scale || c.teacherRatings?.scale || null,
    source: 'seed',
    synthetic: true,
  };
}

export function caseSummary(c) {
  return `Evaluation case — ${c.childRef} (Synthetic)`;
}

/** Everything needed to create one case and its four child items. Pure data, no Jira ids yet. */
export function buildCasePlan(c, data = {}) {
  const stage = STAGES[c.stage];
  if (!stage) throw new Error(`Unknown stage ${c.stage}`);
  const scale = data.ratingScale;
  const caseDescription = adfDoc(
    SYNTHETIC_PANEL,
    adfHeading(3, `Synthetic evaluation referral — ${c.childRef}`),
    adfBullets([
      `Age: ${c.ageYears} · Grade: ${c.grade}`,
      `Referral source: ${c.referralSource}`,
      `Reason: ${c.referralReason}`,
      `Parent rating scale: ${c.parentFormStatus}`,
      `Teacher rating scale: ${c.teacherFormStatus}`,
      `Demo stage: ${stage.title}`,
    ])
  );

  const children = CHILD_ITEMS.map((item) => {
    let lines;
    if (item.kind === 'parentForm') lines = ratingSummaryLines('Parent', c.parentRatings);
    else if (item.kind === 'teacherForm') lines = ratingSummaryLines('Teacher', c.teacherRatings);
    else if (item.kind === 'scoreCfig')
      lines = stage.drawing
        ? [
            `Synthetic complex-figure drawing attached (sample ${c.drawing?.sampleId}).`,
            'Assign this work item to the Constellate Scoring Agent to get a draft score for clinician review.',
          ]
        : ['Waiting for the synthetic drawing to be uploaded.'];
    else lines = ['Report is written by the clinician after all items are complete.'];
    return {
      kind: item.kind,
      label: item.label,
      summary: item.summary(c.childRef),
      labels: [item.label, LABELS.synthetic],
      description: adfDoc(SYNTHETIC_PANEL, adfBullets(lines)),
      targetStatus: stage.children[item.kind],
    };
  });

  return {
    childRef: c.childRef,
    stage: c.stage,
    stageTitle: stage.title,
    summary: caseSummary(c),
    labels: [LABELS.case, LABELS.synthetic],
    description: caseDescription,
    caseProperty: buildCaseProperty(c, scale?.id),
    caseStatus: stage.caseStatus,
    children,
    drawing: stage.drawing ? c.drawing : null,
    draft: stage.draft ? c.draft : null,
    review: stage.review,
  };
}

/** POST /rest/api/3/issue body. `parentKey` makes it a sub-task. */
export function buildIssuePayload({ projectKey, issueTypeId, summary, labels, description, parentKey, properties }) {
  const fields = {
    project: { key: projectKey },
    issuetype: { id: String(issueTypeId) },
    summary,
    labels,
    description,
  };
  if (parentKey) fields.parent = { key: parentKey };
  const body = { fields };
  if (properties && Object.keys(properties).length) {
    body.properties = Object.entries(properties).map(([key, value]) => ({ key, value }));
  }
  return body;
}

// ---------------------------------------------------------------------------------------------
// Draft score + review record
// ---------------------------------------------------------------------------------------------

/**
 * Plausible timestamps for a seeded case so the dashboard's "time from assignment to approval"
 * has something to show. Deterministic given (caseIndex, now).
 */
export function seedTimeline(caseIndex, now = new Date()) {
  const base = now.getTime();
  const day = 24 * 3600 * 1000;
  const assigned = base - (9 - caseIndex) * day - 3 * 3600 * 1000;
  const drafted = assigned + (40 + caseIndex * 3) * 1000; // agent drafts in under a minute
  const reviewHours = [4, 26, 7, 30, 5, 18, 3, 9][caseIndex % 8];
  const reviewed = drafted + reviewHours * 3600 * 1000;
  const iso = (t) => new Date(t).toISOString();
  return { assignedAt: iso(assigned), draftedAt: iso(drafted), reviewedAt: iso(reviewed) };
}

export function annotatedFilename(runId) {
  return `${ANNOTATED_PREFIX}${runId}.png`;
}

/** constellate.draftScore issue property (docs/contracts.md §4) for a precomputed seed draft. */
export function buildDraftProperty({ draft, timeline, sourceAttachmentId, annotatedAttachmentId, warnings = [] }) {
  const score = { ...draft.score };
  delete score.annotated_image; // never store image bytes in the property
  return {
    schema: 1,
    runId: draft.runId,
    source: 'seed',
    invocationType: 'SEED',
    assignedAt: timeline.assignedAt,
    draftedAt: timeline.draftedAt,
    sourceAttachmentId: sourceAttachmentId ? String(sourceAttachmentId) : null,
    annotatedAttachmentId: annotatedAttachmentId ? String(annotatedAttachmentId) : null,
    score,
    warnings: [...warnings, ...(draft.engine === 'fixture' ? ['Seed draft produced by the fixture engine.'] : [])],
    synthetic: true,
  };
}

const sum = (xs) => Math.round(xs.reduce((a, b) => a + Number(b || 0), 0) * 10) / 10;

/** Draft-level decision from per-element actions (docs/contracts.md §5). */
export function decisionFor(elements, draftRejected = false) {
  if (draftRejected) return DECISIONS.rejected;
  return elements.every((e) => e.action === 'accept')
    ? DECISIONS.acceptedUnchanged
    : DECISIONS.acceptedWithAdjustments;
}

/**
 * The synthetic clinician's review: the ground truth of the synthetic drawing is the clinician's
 * final score. Elements where the draft matches are "accept"; others are "adjust".
 */
export function buildReviewRecord({
  issueId,
  issueKey,
  caseKey,
  draftProperty,
  groundTruth,
  reviewerAccountId,
  timeline,
}) {
  const truth = new Map((groundTruth?.per_element || []).map((p) => [p.element_id, Number(p.score)]));
  const elements = draftProperty.score.per_element.map((p) => {
    const agent = Number(p.score);
    const final = truth.has(p.element_id) ? truth.get(p.element_id) : agent;
    const action = final === agent ? 'accept' : 'adjust';
    const el = {
      element_id: p.element_id,
      name: p.name,
      agent_score: agent,
      agent_confidence: p.confidence,
      final_score: final,
      action,
    };
    if (action === 'adjust') el.comment = `Synthetic clinician adjusted ${agent} → ${final}.`;
    return el;
  });
  return {
    schema: 1,
    issueId: String(issueId),
    issueKey,
    caseKey,
    runId: draftProperty.runId,
    rubricVersion: draftProperty.score.rubric_version || RUBRIC_VERSION,
    source: 'seed',
    assignedAt: timeline.assignedAt,
    draftedAt: timeline.draftedAt,
    reviewedAt: timeline.reviewedAt,
    reviewerAccountId: reviewerAccountId || null,
    decision: decisionFor(elements),
    elements,
    agentTotal: sum(elements.map((e) => e.agent_score)),
    finalTotal: sum(elements.map((e) => e.final_score)),
    revision: 1,
    synthetic: true,
  };
}

export function reviewCommentText(record) {
  const accepted = record.elements.filter((e) => e.action === 'accept').length;
  return (
    `Clinician review recorded: ${accepted}/${record.elements.length} elements accepted unchanged; ` +
    `final total ${record.finalTotal}/${MAX_TOTAL}.`
  );
}

/** Comment posted on a seeded review (synthetic clinician). */
export function buildReviewCommentAdf(record) {
  return adfDoc(
    adfPanel('note', '🧪 Synthetic data — seeded clinician review for the demo.'),
    adfParagraph(reviewCommentText(record))
  );
}

/**
 * Comment that mirrors the Scoring Agent's comment format (docs/contracts.md §6) for a seeded draft,
 * clearly marked as precomputed seed data. Links to the annotated attachment by name (no media node).
 */
export function buildDraftCommentAdf(draftProperty, { annotatedName } = {}) {
  const s = draftProperty.score;
  const pct = Math.round((s.overall_confidence ?? 0) * 100);
  const cell = (text, header = false) => ({
    type: header ? 'tableHeader' : 'tableCell',
    attrs: {},
    content: [adfParagraph(String(text))],
  });
  const rows = [
    { type: 'tableRow', content: ['Element', 'Score', 'Max', 'Confidence', 'Note'].map((h) => cell(h, true)) },
    ...s.per_element.map((p) => ({
      type: 'tableRow',
      content: [
        cell(`${p.confidence < 0.6 ? '⚠️ ' : ''}${p.element_id} ${p.name}`),
        cell(p.score),
        cell(p.max ?? 2),
        cell(`${Math.round((p.confidence ?? 0) * 100)}%`),
        cell(p.note || ''),
      ],
    })),
  ];
  const content = [
    adfPanel(
      'note',
      '🧪 Synthetic data — Draft score for clinician review. The clinician makes the final scoring decision.'
    ),
    adfHeading(3, `Constellate Scoring Agent — draft score ${s.total_score} / ${s.max_total ?? MAX_TOTAL} (overall confidence ${pct}%)`),
    adfParagraph('Precomputed for the synthetic demo by Constellate Setup (source: seed).'),
    {
      type: 'table',
      attrs: { isNumberColumnEnabled: false, layout: 'center', width: 900, displayMode: 'default' },
      content: rows,
    },
  ];
  if (s.flags?.length) content.push(adfBullets(s.flags.map((f) => `${f.code}: ${f.message}`)));
  if (annotatedName) content.push(adfParagraph(`Annotated image: see attachment ${annotatedName}.`));
  content.push(
    adfParagraph('Open the Constellate Review panel on this work item to accept, adjust or reject each element.'),
    adfParagraph(`rubric ${s.rubric_version || RUBRIC_VERSION} · run ${draftProperty.runId}`)
  );
  return adfDoc(...content);
}

// ---------------------------------------------------------------------------------------------
// Removal
// ---------------------------------------------------------------------------------------------

/** JQL for every synthetic issue in the project. Project keys are A-Z0-9 so quoting is safe. */
export function syntheticJql(projectKey) {
  if (!/^[A-Z][A-Z0-9_]{0,9}$/.test(projectKey || '')) throw new Error(`Invalid project key ${projectKey}`);
  return `project = "${projectKey}" AND labels = "${LABELS.synthetic}" ORDER BY created DESC`;
}

/** KVS key for per-case seeding progress (lets every step be re-run safely). */
export const seedStateKey = (childRef) => `seed:case:${childRef}`;
export const SEED_STATE_PREFIX = 'seed:case:';

/** Which property keys are written by seeding (exported for tests and docs). */
export const SEED_PROPS = [PROPS.case, PROPS.draftScore];
