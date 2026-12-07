// Unit tests for forge-app/src/intake/logic.js (pure intake logic). Run: npm test (node --test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  adfToText,
  textToAdf,
  sanitizeFreeText,
  isEvaluationReferral,
  normalizeChildRef,
  syntheticRefFromId,
  parseReferralText,
  buildCaseProperty,
  classifyChildren,
  computeDomainScores,
  normalizeRatings,
  formReceived,
  compareInformants,
  findDrawing,
  scoringStage,
  checkCompleteness,
  buildTeacherReminder,
  summarizeCaseStatus,
  agreementFromReview,
} from '../src/intake/logic.js';
import { CBC_DEMO_1 } from '../src/intake/scales.js';

// ---------- fixtures ----------
const ratings = (informant, perDomain) => ({
  scale: 'cbc-demo-1',
  informant,
  completedAt: '2026-12-01T10:00:00Z',
  items: CBC_DEMO_1.items.map((it) => ({ ...it, value: perDomain[it.domain] })),
});
const parentR = ratings('parent', { attention: 3, hyperactivity: 2, mood: 1, social: 1, learning: 2 });
const teacherR = ratings('teacher', { attention: 1, hyperactivity: 2, mood: 1, social: 2, learning: 2 });

const child = (key, id, label, status = 'To Do', cat = 'new', attachments = []) => ({
  key,
  id,
  fields: { summary: key, labels: [label, 'synthetic'], status: { name: status, statusCategory: { key: cat } }, attachment: attachments },
});
const subtasks = [
  child('CNST-11', '1011', 'constellate-parent-form'),
  child('CNST-12', '1012', 'constellate-teacher-form'),
  child('CNST-13', '1013', 'constellate-score-cfig', 'To Do', 'new', [
    { id: 1, filename: 'constellate-annotated-run1.png', mimeType: 'image/png', created: '2026-12-03' },
    { id: 2, filename: 'drawing-old.png', mimeType: 'image/png', created: '2026-12-01' },
    { id: 3, filename: 'drawing.jpg', mimeType: 'image/jpeg', created: '2026-12-02' },
    { id: 4, filename: 'notes.pdf', mimeType: 'application/pdf', created: '2026-12-04' },
  ]),
  child('CNST-14', '1014', 'constellate-report'),
];
const baseCtx = (over = {}) => ({
  caseKey: 'CNST-10',
  caseId: '1010',
  caseStatus: 'To Do',
  caseData: {
    schema: 1, childRef: 'SYN-0007', ageYears: 9, grade: '4', referralReason: 'Attention concerns at school',
    referralSource: 'JSM portal', parentFormStatus: 'missing', teacherFormStatus: 'missing',
    parentRatings: null, teacherRatings: null, synthetic: true,
  },
  children: classifyChildren(subtasks),
  draft: null,
  review: null,
  brief: null,
  ...over,
});
const review = (decision = 'accepted_with_adjustments') => ({
  schema: 1, issueId: '1013', issueKey: 'CNST-13', caseKey: 'CNST-10', decision, rubricVersion: 'ccf-1.0',
  reviewedAt: '2026-12-04T12:00:00Z', agentTotal: 31.5, finalTotal: 30,
  elements: [
    { element_id: 'E01', name: 'Base rectangle', agent_score: 2, final_score: 2, action: 'accept' },
    { element_id: 'E02', name: 'Diagonal cross', agent_score: 2, final_score: 1, action: 'adjust' },
    { element_id: 'E03', name: 'Horizontal midline', agent_score: 0.5, final_score: 0, action: 'reject' },
  ],
});
const draft = { schema: 1, draftedAt: '2026-12-03T10:00:00Z', score: { total_score: 31.5, max_total: 36, overall_confidence: 0.82, flags: [] } };

// ---------- ADF / text ----------
test('adfToText flattens paragraphs and hard breaks', () => {
  const adf = { type: 'doc', content: [
    { type: 'paragraph', content: [{ type: 'text', text: 'Child ref: SYN-7' }, { type: 'hardBreak' }, { type: 'text', text: 'Age: 9' }] },
    { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Grade: 4' }] }] }] },
  ] };
  assert.equal(adfToText(adf), 'Child ref: SYN-7\nAge: 9\nGrade: 4\n\n');
  assert.equal(adfToText(null), '');
  assert.equal(adfToText('plain'), 'plain');
});

test('textToAdf makes one paragraph per non-empty line', () => {
  const doc = textToAdf('a\n\nb');
  assert.equal(doc.type, 'doc');
  assert.equal(doc.content.length, 2);
  assert.equal(doc.content[1].content[0].text, 'b');
});

test('sanitizeFreeText removes emails and phone numbers and caps length', () => {
  const s = sanitizeFreeText('Call 555-123-4567 or mail a.b@example.com now');
  assert.ok(!s.includes('example.com'));
  assert.ok(!s.includes('4567'));
  assert.equal(sanitizeFreeText('x'.repeat(600), 10).length, 10);
});

// ---------- referral recognition ----------
test('isEvaluationReferral matches request type, issue type or label', () => {
  assert.equal(isEvaluationReferral({ requestTypeName: 'Evaluation referral' }).reason, 'request type');
  assert.equal(isEvaluationReferral({ issueTypeName: 'evaluation REFERRAL' }).reason, 'issue type');
  assert.equal(isEvaluationReferral({ labels: ['evaluation-referral'] }).reason, 'label');
  assert.equal(isEvaluationReferral({ issueTypeName: 'Task', labels: ['x'] }).match, false);
});

test('isEvaluationReferral never matches the app\'s own items', () => {
  assert.equal(isEvaluationReferral({ labels: ['evaluation-referral', 'constellate-case'] }).match, false);
  assert.equal(isEvaluationReferral({ issueTypeName: 'Evaluation referral', labels: ['constellate-report'] }).match, false);
});

test('child refs normalise and generate deterministically', () => {
  assert.equal(normalizeChildRef('syn-7'), 'SYN-0007');
  assert.equal(normalizeChildRef('ref SYN 0042 here'), 'SYN-0042');
  assert.equal(normalizeChildRef('Alex'), null);
  assert.equal(syntheticRefFromId('10045'), 'SYN-0045');
  assert.equal(syntheticRefFromId('7'), 'SYN-0007');
});

test('parseReferralText reads labelled fields', () => {
  const p = parseReferralText('Child ref: SYN-0007\nAge: 9 years\nGrade: Grade 4\nReason for referral: Trouble focusing in class\nReferred by: School counsellor');
  assert.deepEqual(p, { childRef: 'SYN-0007', ageYears: 9, grade: '4', referralReason: 'Trouble focusing in class', referralSource: 'School counsellor' });
});

test('parseReferralText tolerates missing fields and free text', () => {
  const p = parseReferralText('Teacher reports difficulty finishing written work.\nAge: 300');
  assert.equal(p.childRef, null);
  assert.equal(p.ageYears, null, 'implausible age is dropped');
  assert.equal(p.referralReason, 'Teacher reports difficulty finishing written work.');
});

test('buildCaseProperty fills defaults and is always synthetic', () => {
  const c = buildCaseProperty({ childRef: null, ageYears: 8 }, { fallbackRef: 'SYN-0001' });
  assert.equal(c.childRef, 'SYN-0001');
  assert.equal(c.parentFormStatus, 'missing');
  assert.equal(c.teacherFormStatus, 'missing');
  assert.equal(c.synthetic, true);
  assert.equal(c.schema, 1);
});

// ---------- children / ratings ----------
test('classifyChildren finds child items by label only', () => {
  const c = classifyChildren(subtasks);
  assert.equal(c.parentForm.key, 'CNST-11');
  assert.equal(c.scoreCfig.attachments.length, 4);
  assert.equal(classifyChildren([]).report, null);
});

test('computeDomainScores averages item values per domain', () => {
  assert.deepEqual(computeDomainScores([
    { domain: 'mood', value: 1 }, { domain: 'mood', value: 2 }, { domain: 'social', value: 3 }, { domain: 'x', value: 'bad' },
  ]), { mood: 1.5, social: 3 });
  const n = normalizeRatings(parentR);
  assert.equal(n.domainScores.attention, 3);
  assert.equal(normalizeRatings(null), null);
});

test('formReceived honours status, ratings, or a done child item', () => {
  assert.equal(formReceived(baseCtx(), 'parent'), false);
  assert.equal(formReceived(baseCtx({ caseData: { ...baseCtx().caseData, parentFormStatus: 'received' } }), 'parent'), true);
  assert.equal(formReceived(baseCtx({ caseData: { ...baseCtx().caseData, teacherRatings: teacherR } }), 'teacher'), true);
  const ctx = baseCtx();
  ctx.children.parentForm.statusCategory = 'done';
  assert.equal(formReceived(ctx, 'parent'), true);
});

// ---------- conflicts ----------
test('compareInformants flags domains at or above threshold', () => {
  const r = compareInformants(parentR, teacherR, 1);
  assert.equal(r.available, true);
  assert.deepEqual(r.conflicts.map((c) => c.domain), ['attention', 'social']);
  const att = r.conflicts.find((c) => c.domain === 'attention');
  assert.equal(att.difference, 2);
  assert.equal(att.direction, 'parent');
  assert.match(att.explanation, /parent rated more concerns/);
  assert.equal(compareInformants(parentR, teacherR, 2.5).conflicts.length, 0);
});

test('compareInformants explains when a form is missing', () => {
  const r = compareInformants(parentR, null);
  assert.equal(r.available, false);
  assert.deepEqual(r.missing, ['teacher']);
  assert.match(r.message, /teacher rating form is not in/);
});

test('compareInformants defaults a bad threshold', () => {
  assert.equal(compareInformants(parentR, teacherR, -1).threshold, 1);
});

// ---------- scoring stage ----------
test('findDrawing picks newest non-annotated image', () => {
  assert.equal(findDrawing(baseCtx().children.scoreCfig.attachments).filename, 'drawing.jpg');
  assert.equal(findDrawing([]), null);
});

test('scoringStage walks the pipeline', () => {
  assert.equal(scoringStage(baseCtx()).stage, 'awaiting-draft');
  const noDrawing = baseCtx();
  noDrawing.children.scoreCfig.attachments = [];
  assert.equal(scoringStage(noDrawing).stage, 'awaiting-drawing');
  assert.equal(scoringStage(baseCtx({ draft })).stage, 'draft-pending-review');
  assert.match(scoringStage(baseCtx({ draft })).text, /pending clinician review/);
  assert.equal(scoringStage(baseCtx({ draft, review: review() })).stage, 'reviewed');
  assert.equal(scoringStage(baseCtx({ draft, review: review('rejected') })).stage, 'draft-rejected');
  assert.equal(scoringStage(baseCtx({ children: {} })).stage, 'no-item');
});

test('agreementFromReview counts element actions', () => {
  assert.deepEqual(agreementFromReview(review()), { total: 3, accepted: 1, adjusted: 1, rejected: 1, acceptedRate: 1 / 3 });
  assert.equal(agreementFromReview(null), null);
});

// ---------- completeness ----------
test('checkCompleteness lists what is missing', () => {
  const r = checkCompleteness(baseCtx());
  assert.equal(r.ready, false);
  assert.ok(r.missing.includes('Parent rating form received'));
  assert.ok(r.missing.includes('Draft score produced by the agent'));
  assert.ok(!r.missing.includes('Complex figure drawing attached'));
  assert.match(r.message, /Still needed/);
});

test('checkCompleteness is ready once forms, draft and review are in', () => {
  const ctx = baseCtx({
    caseData: { ...baseCtx().caseData, parentRatings: parentR, teacherRatings: teacherR },
    draft,
    review: review(),
  });
  const r = checkCompleteness(ctx);
  assert.equal(r.ready, true);
  assert.deepEqual(r.missing, ['Report complete']);
});

test('checkCompleteness reports missing child items', () => {
  const r = checkCompleteness(baseCtx({ children: classifyChildren(subtasks.slice(0, 2)) }));
  assert.ok(r.missing.includes('Complex figure item work item exists'));
});

// ---------- reminder / summary ----------
test('teacher reminder has no PII and is never sent', () => {
  const r = buildTeacherReminder(baseCtx());
  assert.equal(r.needed, true);
  assert.equal(r.sent, false);
  assert.match(r.text, /SYN-0007/);
  assert.match(r.text, /Synthetic/);
  assert.doesNotMatch(r.text, /@|\d{3}-\d{4}/);
  const received = buildTeacherReminder(baseCtx({ caseData: { ...baseCtx().caseData, teacherFormStatus: 'received' } }));
  assert.equal(received.needed, false);
});

test('summarizeCaseStatus covers forms, scoring stage and agreement', () => {
  const s = summarizeCaseStatus(baseCtx({ caseData: { ...baseCtx().caseData, parentRatings: parentR, teacherRatings: teacherR }, draft, review: review() }));
  assert.equal(s.scoringStage, 'reviewed');
  assert.match(s.summary, /Clinician-approved score 30 \/ 36/);
  assert.match(s.summary, /SYN-0007 \(Synthetic\)/);
  assert.deepEqual(s.conflicts, ['Attention', 'Social']);
  assert.equal(s.agreement.accepted, 1);
});

test('no forbidden wording in any generated text', () => {
  const ctx = baseCtx({ caseData: { ...baseCtx().caseData, parentRatings: parentR, teacherRatings: teacherR }, draft });
  const all = JSON.stringify([
    checkCompleteness(ctx), summarizeCaseStatus(ctx), buildTeacherReminder(ctx), compareInformants(parentR, teacherR),
  ]);
  assert.doesNotMatch(all, /diagnos/i);
});
