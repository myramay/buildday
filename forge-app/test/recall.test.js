import test from 'node:test';
import assert from 'node:assert/strict';
import { computeTrialProfile, isScoreItem, trialOf } from '../src/review/logic.js';
import { LABELS, RECALL_ITEMS } from '../src/shared/constants.js';

test('copy and both recall items are score items, other items are not', () => {
  assert.equal(isScoreItem([LABELS.scoreCfig, 'synthetic']), true);
  assert.equal(isScoreItem([LABELS.scoreRecallImmediate]), true);
  assert.equal(isScoreItem([LABELS.scoreRecallDelayed]), true);
  assert.equal(isScoreItem([LABELS.parentForm]), false);
  assert.equal(trialOf([LABELS.scoreRecallDelayed, 'synthetic']), 'delayed');
  assert.equal(trialOf([LABELS.scoreCfig]), 'copy');
  assert.equal(trialOf(['x']), null);
  assert.deepEqual(RECALL_ITEMS.map((r) => r.summary('SYN-0001')), ['Score: Immediate Recall — SYN-0001', 'Score: Delayed Recall — SYN-0001']);
});

test('retention is each recall total relative to the copy', () => {
  const p = computeTrialProfile([
    { trial: 'copy', key: 'CNST-4', total: 30, source: 'final' },
    { trial: 'immediate', key: 'CNST-6', total: 21, source: 'draft' },
    { trial: 'delayed', key: 'CNST-7', total: null, source: null },
  ]);
  assert.deepEqual(p.trials.map((t) => t.total), [30, 21, null]);
  assert.equal(p.trials[1].retention, 0.7);
  assert.equal(p.trials[2].retention, null);
  assert.equal(p.scored, 2);
  assert.equal(p.hasRecallItems, true);
});

test('recall trials go to the demo cases that have a copy drawing, with labelled sub-tasks', async () => {
  const { recallCases, recallItemPayload } = await import('../src/seed/recall.js');
  const data = { cases: [{ childRef: 'SYN-0001' }, { childRef: 'SYN-0003', drawing: { sampleId: 'SYN-0001' } }, { childRef: 'SYN-0009', drawing: { sampleId: 'NOPE' } }] };
  const recall = { bySample: { 'SYN-0001': {} } };
  assert.deepEqual(recallCases(data, recall), [{ childRef: 'SYN-0003', sampleId: 'SYN-0001' }]);
  const body = recallItemPayload({ projectKey: 'CNST', subtaskTypeId: '10003', caseKey: 'CNST-9', childRef: 'SYN-0003', item: RECALL_ITEMS[1] });
  assert.equal(body.fields.summary, 'Score: Delayed Recall — SYN-0003');
  assert.deepEqual(body.fields.labels, [LABELS.scoreRecallDelayed, 'synthetic']);
  assert.deepEqual(body.fields.parent, { key: 'CNST-9' });
  assert.match(JSON.stringify(body.fields.description), /Synthetic demo data/);
  // the generated bundle covers every demo case that has a copy drawing
  const real = recallCases();
  assert.ok(real.length >= 6, `expected recall drawings for the drawing cases, got ${real.length}`);
});

test('a case without recall items has no recall profile to show', () => {
  const p = computeTrialProfile([{ trial: 'copy', key: 'CNST-4', total: 30, source: 'final' }]);
  assert.equal(p.hasRecallItems, false);
  assert.equal(p.scored, 1);
  assert.equal(p.trials[1].key, null);
});
