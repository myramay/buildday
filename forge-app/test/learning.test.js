import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyState, examplesFromRecords, historyEntry, learnableReviews, learningSummary, withHistory } from '../src/review/learning.js';
import { buildReviewRecord } from '../src/review/logic.js';

const meas = { recall: 0.9, tight: 0.8, min_part: 0.7, precision: 0.9, ink_prec: 0.6, disp: 0.02, log_scale: 0.05, scale_gain: 0, r0: 0.85, anchored: 1, not_found: 0 };

const record = (id, elements, decision = 'accepted_with_adjustments') => ({ issueId: id, issueKey: `CNST-${id}`, decision, elements });

test('examplesFromRecords keeps reviewed elements that carry measurements', () => {
  const recs = [
    record('1', [
      { element_id: 'E01', rule_score: 2, final_score: 2, measurements: meas },
      { element_id: 'E02', rule_score: 1, final_score: 2, measurements: meas },
      { element_id: 'E03', final_score: 2 }, // old record: no measurements -> skipped
    ]),
    record('2', [{ element_id: 'E01', rule_score: 2, final_score: null, measurements: meas }], 'rejected'),
    record('3', [{ element_id: 'E15', rule_score: 0.5, final_score: 1, measurements: meas }]),
  ];
  const ex = examplesFromRecords(recs);
  assert.equal(ex.length, 3);
  assert.deepEqual(ex.map((e) => e.group), ['1', '1', '3']);
  assert.deepEqual(ex[1], { element_id: 'E02', measurements: meas, rule_score: 1, final_score: 2, group: '1' });
  assert.equal(learnableReviews(recs), 2);
});

test('history is appended newest last and capped', () => {
  let s = emptyState();
  for (let i = 0; i < 45; i++) s = withHistory(s, { at: String(i) });
  assert.equal(s.history.length, 40);
  assert.equal(s.history[39].at, '44');
  assert.equal(s.history[0].at, '5');
});

test('historyEntry summarises a retrain report', () => {
  const e = historyEntry(
    { reviews: 12, elements: 216, heldout_agreement: { rules: 0.8, pretrained: 0.83, retrained: 0.86 }, reason: 'ok' },
    { at: 'T', modelId: 'clinic-1', activated: true },
  );
  assert.deepEqual(e, { at: 'T', reviews: 12, elements: 216, rules: 0.8, pretrained: 0.83, retrained: 0.86, activated: true, modelId: 'clinic-1', reason: 'ok' });
});

test('learningSummary never exposes model weights and labels the active model', () => {
  const state = { mode: 'learned', model: { id: 'clinic-1', trained_on: { reviews: 9 }, W: [[1]], b: [0] }, history: [] };
  const s = learningSummary(state, [], null);
  assert.equal(s.active.kind, 'clinic');
  assert.match(s.active.label, /9 clinician-reviewed drawings/);
  assert.equal(JSON.stringify(s).includes('"W"'), false);
  assert.equal(learningSummary({ ...state, mode: 'rules' }, [], null).active.kind, 'rules');
  assert.equal(learningSummary({ mode: 'learned', model: null }, [], null).active.kind, 'pretrained');
});

test('review records keep the rule score and measurements from the draft', () => {
  const per = [
    { element_id: 'E01', name: 'Base rectangle', score: 2, confidence: 0.9, rule_score: 1, measurements: meas },
    ...Array.from({ length: 17 }, (_, i) => ({ element_id: `E${String(i + 2).padStart(2, '0')}`, name: 'x', score: 2, confidence: 0.9 })),
  ];
  const draft = { runId: 'run_1', source: 'agent', score: { per_element: per, total_score: 36, model: { id: 'pretrained-synthetic-v1' } } };
  const input = { runId: 'run_1', decision: 'reviewed', elements: per.map((e) => ({ element_id: e.element_id, action: 'accept', final_score: e.score })) };
  const rec = buildReviewRecord({ draft, input, issue: { id: 10, key: 'CNST-10' }, reviewerAccountId: 'u1' });
  assert.equal(rec.elements[0].rule_score, 1);
  assert.deepEqual(rec.elements[0].measurements, meas);
  assert.equal('measurements' in rec.elements[1], false);
  assert.equal(rec.modelId, 'pretrained-synthetic-v1');
});
