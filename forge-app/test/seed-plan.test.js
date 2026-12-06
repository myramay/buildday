// Unit tests for the pure seed-plan logic (node:test, no Forge runtime needed).
import { compareInformants } from '../src/intake/logic.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';

import seedData from '../src/seed/generated/seed-data.js';
import {
  STAGES,
  validateSeedData,
  buildSeedSteps,
  buildCasePlan,
  buildIssuePayload,
  buildDraftProperty,
  buildReviewRecord,
  decisionFor,
  reviewCommentText,
  buildDraftCommentAdf,
  seedTimeline,
  syntheticJql,
  containsBannedWord,
  annotatedFilename,
} from '../src/seed/plan.js';
import { LABELS, PROPS, DECISIONS, STATUS, ANNOTATED_PREFIX } from '../src/shared/constants.js';

const draftFixture = {
  runId: 'run_seed_test',
  engine: 'engine',
  score: {
    rubric_version: 'ccf-1.0',
    per_element: [
      { element_id: 'E01', name: 'Base rectangle', score: 2, max: 2, confidence: 0.9, bbox: [0, 0, 1, 1], note: 'ok' },
      { element_id: 'E02', name: 'Diagonal cross', score: 1, max: 2, confidence: 0.55, bbox: [0, 0, 1, 1], note: 'x' },
      { element_id: 'E03', name: 'Horizontal midline', score: 0, max: 2, confidence: 0.7, bbox: [0, 0, 1, 1], note: 'y' },
    ],
    total_score: 3,
    max_total: 36,
    overall_confidence: 0.72,
    flags: [],
  },
};

test('generated seed data is valid and has the 8 demo stages in order', () => {
  assert.deepEqual(validateSeedData(seedData), []);
  assert.deepEqual(
    seedData.cases.map((c) => c.stage),
    ['new_referral', 'missing_teacher_form', 'scoring_pending', 'scoring_pending',
      'needs_review', 'needs_review', 'complete', 'complete']
  );
  assert.deepEqual(seedData.cases.map((c) => c.childRef), [
    'SYN-0001', 'SYN-0002', 'SYN-0003', 'SYN-0004', 'SYN-0005', 'SYN-0006', 'SYN-0007', 'SYN-0008',
  ]);
});

test('SYN-0002 is missing only the teacher form; some cases have parent–teacher conflicts', () => {
  const c2 = seedData.cases[1];
  assert.equal(c2.parentFormStatus, 'received');
  assert.equal(c2.teacherFormStatus, 'missing');
  // Uses the Intake Coordinator's own conflict logic (cbc-demo-1 domain means, default threshold).
  const conflicts = seedData.cases.filter(
    (c) => c.parentRatings && c.teacherRatings && compareInformants(c.parentRatings, c.teacherRatings).conflicts.length > 0
  );
  assert.ok(conflicts.length >= 2, 'expected at least two cases with informant conflicts');
});

test('seed data never contains banned words, real-looking names, or image bytes in drafts', () => {
  const text = JSON.stringify(seedData, (k, v) => (/Base64$/.test(k) ? undefined : v));
  assert.equal(containsBannedWord(text), false);
  for (const c of seedData.cases) {
    if (c.draft) assert.equal('annotated_image' in c.draft.score, false);
  }
  assert.equal(containsBannedWord('Draft score for clinician review'), false);
  assert.equal(containsBannedWord('a Diagnostic note'), true);
});

test('validateSeedData reports missing pieces', () => {
  const bad = { cases: [{ childRef: 'X1', stage: 'complete' }, { childRef: 'SYN-0002', stage: 'nope' }] };
  const errs = validateSeedData(bad);
  assert.ok(errs.some((e) => e.includes('SYN-0000')));
  assert.ok(errs.some((e) => e.includes('needs a drawing')));
  assert.ok(errs.some((e) => e.includes('unknown stage')));
});

test('buildSeedSteps makes two small steps per case', () => {
  const steps = buildSeedSteps(seedData);
  assert.equal(steps.length, 16);
  assert.deepEqual(steps[0], { index: 0, caseIndex: 0, phase: 'create', childRef: 'SYN-0001', stage: 'new_referral' });
  assert.equal(steps[15].phase, 'finish');
  assert.equal(steps[15].childRef, 'SYN-0008');
});

test('case plan uses shared labels, summaries and synthetic markers', () => {
  const plan = buildCasePlan(seedData.cases[2], seedData);
  assert.deepEqual(plan.labels, [LABELS.case, LABELS.synthetic]);
  assert.match(plan.summary, /SYN-0003.*Synthetic/);
  assert.equal(plan.caseProperty.synthetic, true);
  assert.equal(plan.caseProperty.childRef, 'SYN-0003');
  assert.equal(plan.children.length, 4);
  const score = plan.children.find((c) => c.kind === 'scoreCfig');
  assert.equal(score.summary, 'Score: Complex Figure — SYN-0003');
  assert.deepEqual(score.labels, [LABELS.scoreCfig, LABELS.synthetic]);
  assert.equal(score.targetStatus, null, 'scoring-pending items stay unassigned in To Do');
  assert.ok(plan.drawing.pngBase64.length > 100);
  assert.equal(plan.draft, null);
  assert.match(JSON.stringify(plan.description), /Synthetic/);
});

test('stage targets: needs review and complete use the shared status fallbacks', () => {
  const nr = buildCasePlan(seedData.cases[4], seedData).children.find((c) => c.kind === 'scoreCfig');
  const done = buildCasePlan(seedData.cases[6], seedData).children.find((c) => c.kind === 'scoreCfig');
  assert.deepEqual(nr.targetStatus, STATUS.needsReview);
  assert.deepEqual(done.targetStatus, STATUS.scored);
  assert.equal(STAGES.complete.review, true);
  assert.equal(STAGES.needs_review.review, false);
  const first = buildCasePlan(seedData.cases[0], seedData);
  assert.equal(first.caseStatus, null);
  assert.equal(first.drawing, null);
});

test('buildIssuePayload builds a sub-task with properties', () => {
  const body = buildIssuePayload({
    projectKey: 'CNST', issueTypeId: 10003, summary: 's', labels: ['synthetic'],
    description: { type: 'doc', version: 1, content: [] }, parentKey: 'CNST-1',
    properties: { [PROPS.case]: { a: 1 } },
  });
  assert.deepEqual(body.fields.parent, { key: 'CNST-1' });
  assert.equal(body.fields.issuetype.id, '10003');
  assert.deepEqual(body.properties, [{ key: 'constellate.case', value: { a: 1 } }]);
  const noProps = buildIssuePayload({ projectKey: 'CNST', issueTypeId: 1, summary: 's', labels: [], description: null });
  assert.equal('properties' in noProps, false);
  assert.equal('parent' in noProps.fields, false);
});

test('draft property follows the contract and never carries image bytes', () => {
  const timeline = seedTimeline(4, new Date('2026-12-05T12:00:00Z'));
  const prop = buildDraftProperty({
    draft: { ...draftFixture, score: { ...draftFixture.score, annotated_image: 'AAAA' } },
    timeline, sourceAttachmentId: 101, annotatedAttachmentId: 102,
  });
  assert.equal(prop.schema, 1);
  assert.equal(prop.source, 'seed');
  assert.equal(prop.synthetic, true);
  assert.equal(prop.sourceAttachmentId, '101');
  assert.equal(prop.annotatedAttachmentId, '102');
  assert.equal('annotated_image' in prop.score, false);
  assert.ok(JSON.stringify(prop).length < 32 * 1024);
  assert.ok(Date.parse(prop.draftedAt) > Date.parse(prop.assignedAt));
});

test('real generated drafts fit in an issue property (<32 KB)', () => {
  for (const c of seedData.cases.filter((x) => x.draft)) {
    const prop = buildDraftProperty({ draft: c.draft, timeline: seedTimeline(5), sourceAttachmentId: 1, annotatedAttachmentId: 2 });
    assert.ok(JSON.stringify(prop).length < 32 * 1024, `${c.childRef} draft property too large`);
  }
});

test('review record: ground truth is the final score, mismatches are adjustments', () => {
  const timeline = seedTimeline(6, new Date('2026-12-05T12:00:00Z'));
  const draftProperty = buildDraftProperty({ draft: draftFixture, timeline, sourceAttachmentId: 1, annotatedAttachmentId: 2 });
  const groundTruth = { per_element: [
    { element_id: 'E01', score: 2 }, { element_id: 'E02', score: 2 }, { element_id: 'E03', score: 0 },
  ], total_score: 4 };
  const rec = buildReviewRecord({
    issueId: 10045, issueKey: 'CNST-12', caseKey: 'CNST-10', draftProperty, groundTruth,
    reviewerAccountId: 'acc-1', timeline,
  });
  assert.equal(rec.issueId, '10045');
  assert.equal(rec.source, 'seed');
  assert.equal(rec.synthetic, true);
  assert.equal(rec.decision, DECISIONS.acceptedWithAdjustments);
  assert.deepEqual(rec.elements.map((e) => e.action), ['accept', 'adjust', 'accept']);
  assert.equal(rec.elements[1].final_score, 2);
  assert.equal(rec.agentTotal, 3);
  assert.equal(rec.finalTotal, 4);
  assert.equal(rec.revision, 1);
  assert.ok(Date.parse(rec.reviewedAt) > Date.parse(rec.draftedAt));
  assert.equal(reviewCommentText(rec), 'Clinician review recorded: 2/3 elements accepted unchanged; final total 4/36.');
});

test('decisionFor covers all three decisions', () => {
  assert.equal(decisionFor([{ action: 'accept' }, { action: 'accept' }]), DECISIONS.acceptedUnchanged);
  assert.equal(decisionFor([{ action: 'accept' }, { action: 'reject' }]), DECISIONS.acceptedWithAdjustments);
  assert.equal(decisionFor([{ action: 'accept' }], true), DECISIONS.rejected);
});

test('seeded complete cases produce review records consistent with their data', () => {
  seedData.cases.filter((c) => c.stage === 'complete').forEach((c, i) => {
    const timeline = seedTimeline(6 + i);
    const draftProperty = buildDraftProperty({ draft: c.draft, timeline, sourceAttachmentId: 1, annotatedAttachmentId: 2 });
    const rec = buildReviewRecord({ issueId: 1, issueKey: 'CNST-1', caseKey: 'CNST-0', draftProperty,
      groundTruth: c.drawing.groundTruth, reviewerAccountId: 'a', timeline });
    assert.equal(rec.elements.length, c.draft.score.per_element.length);
    assert.equal(rec.finalTotal, Math.round(c.drawing.groundTruth.total_score * 10) / 10);
  });
});

test('agent-style seed comment has the synthetic panel, table and footer', () => {
  const prop = buildDraftProperty({ draft: draftFixture, timeline: seedTimeline(4), sourceAttachmentId: 1, annotatedAttachmentId: 2 });
  const adf = buildDraftCommentAdf(prop, { annotatedName: annotatedFilename(prop.runId) });
  const s = JSON.stringify(adf);
  assert.equal(adf.content[0].type, 'panel');
  assert.match(s, /Draft score for clinician review/);
  assert.match(s, /⚠️ E02/);
  assert.match(s, new RegExp(`${ANNOTATED_PREFIX}run_seed_test.png`));
  assert.match(s, /rubric ccf-1.0 · run run_seed_test/);
  assert.equal(containsBannedWord(s), false);
});

test('syntheticJql validates the project key', () => {
  assert.equal(syntheticJql('CNST'), 'project = "CNST" AND labels = "synthetic" ORDER BY created DESC');
  assert.throws(() => syntheticJql('cnst" OR 1=1'));
});
