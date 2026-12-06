import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildReviewRecord,
  buildSummaryAdf,
  isScoreItem,
  parseScore,
  summaryLine,
  validateReviewInput,
  ReviewValidationError,
} from '../src/review/logic.js';
import { computeMetrics, formatDuration, formatPct, formatSigned } from '../src/review/metrics.js';

const NAMES = ['Base rectangle', 'Diagonal cross', 'Horizontal midline'];
function makeDraft({ scores = [2, 1, 0.5], source = 'agent', runId = 'run_1' } = {}) {
  const per_element = scores.map((s, i) => ({
    element_id: `E0${i + 1}`,
    name: NAMES[i],
    score: s,
    max: 2,
    confidence: 0.9 - i * 0.2,
    bbox: [0, 0, 1, 1],
    note: 'note',
  }));
  return {
    schema: 1,
    runId,
    source,
    assignedAt: '2026-12-05T10:00:00.000Z',
    draftedAt: '2026-12-05T10:01:00.000Z',
    annotatedAttachmentId: '10031',
    score: { rubric_version: 'ccf-1.0', per_element, total_score: scores.reduce((a, b) => a + b, 0), max_total: 36 },
    synthetic: true,
  };
}
const ISSUE = { id: '10045', key: 'CNST-12', caseKey: 'CNST-10' };
const NOW = new Date('2026-12-05T12:00:00.000Z');

describe('review validation', () => {
  test('parseScore accepts only rubric values', () => {
    assert.equal(parseScore('0.5'), 0.5);
    assert.equal(parseScore(2), 2);
    assert.equal(parseScore(0), 0);
    assert.equal(parseScore('1.5'), null);
    assert.equal(parseScore(''), null);
    assert.equal(parseScore(undefined), null);
  });

  test('isScoreItem checks the label', () => {
    assert.ok(isScoreItem(['synthetic', 'constellate-score-cfig']));
    assert.ok(!isScoreItem(['constellate-case']));
    assert.ok(!isScoreItem(undefined));
  });

  test('every element must be decided unless the draft is rejected', () => {
    const draft = makeDraft();
    assert.throws(
      () => validateReviewInput(draft, { elements: [{ element_id: 'E01', action: 'accept' }] }),
      (e) => e instanceof ReviewValidationError && /missing: E02, E03/.test(e.message),
    );
    const ok = validateReviewInput(draft, { decision: 'rejected', elements: [] });
    assert.equal(ok.rejected, true);
  });

  test('adjust/reject require a valid final score', () => {
    const draft = makeDraft();
    const base = [
      { element_id: 'E01', action: 'accept' },
      { element_id: 'E02', action: 'accept' },
    ];
    assert.throws(() => validateReviewInput(draft, { elements: [...base, { element_id: 'E03', action: 'adjust' }] }), /final score/);
    assert.throws(() => validateReviewInput(draft, { elements: [...base, { element_id: 'E03', action: 'reject', final_score: 1.5 }] }), /not a valid score|final score/);
    assert.throws(() => validateReviewInput(draft, { elements: [...base, { element_id: 'E03', action: 'maybe' }] }), /action/);
    assert.throws(() => validateReviewInput(draft, { elements: [...base, { element_id: 'E99', action: 'accept' }] }), /Unknown element/);
    assert.throws(
      () => validateReviewInput(draft, { elements: [...base, base[0], { element_id: 'E03', action: 'accept' }] }),
      /twice/,
    );
  });

  test('no draft → error', () => {
    assert.throws(() => validateReviewInput(null, { elements: [] }), /no draft/);
  });
});

describe('review record building', () => {
  test('all accepted → accepted_unchanged, final = agent', () => {
    const draft = makeDraft();
    const rec = buildReviewRecord({
      draft,
      issue: ISSUE,
      reviewerAccountId: 'acc-1',
      now: NOW,
      input: { elements: draft.score.per_element.map((e) => ({ element_id: e.element_id, action: 'accept', final_score: 0 })) },
    });
    assert.equal(rec.decision, 'accepted_unchanged');
    assert.equal(rec.finalTotal, 3.5);
    assert.equal(rec.agentTotal, 3.5);
    assert.deepEqual(rec.elements.map((e) => e.final_score), [2, 1, 0.5]);
    assert.equal(rec.reviewerAccountId, 'acc-1');
    assert.equal(rec.reviewedAt, NOW.toISOString());
    assert.equal(rec.revision, 1);
    assert.equal(rec.synthetic, true);
    assert.equal(rec.source, 'agent');
    assert.equal(rec.caseKey, 'CNST-10');
    assert.equal(rec.issueId, '10045');
  });

  test('reviewerAccountId comes from the caller, not the input', () => {
    const draft = makeDraft();
    const rec = buildReviewRecord({
      draft,
      issue: ISSUE,
      reviewerAccountId: 'ctx-user',
      now: NOW,
      input: { reviewerAccountId: 'spoofed', elements: draft.score.per_element.map((e) => ({ element_id: e.element_id, action: 'accept' })) },
    });
    assert.equal(rec.reviewerAccountId, 'ctx-user');
    assert.throws(() => buildReviewRecord({ draft, issue: ISSUE, reviewerAccountId: null, input: {} }), /attribute/);
  });

  test('adjustments and rejections → accepted_with_adjustments; adjust-to-same normalizes to accept', () => {
    const draft = makeDraft();
    const rec = buildReviewRecord({
      draft,
      issue: ISSUE,
      reviewerAccountId: 'acc-1',
      now: NOW,
      previous: { revision: 2 },
      input: {
        elements: [
          { element_id: 'E01', action: 'adjust', final_score: '2' },
          { element_id: 'E02', action: 'adjust', final_score: 0.5, comment: '  slightly misplaced ' },
          { element_id: 'E03', action: 'reject', final_score: 0 },
        ],
      },
    });
    assert.equal(rec.decision, 'accepted_with_adjustments');
    assert.deepEqual(rec.elements.map((e) => e.action), ['accept', 'adjust', 'reject']);
    assert.equal(rec.elements[1].comment, 'slightly misplaced');
    assert.equal(rec.finalTotal, 2.5);
    assert.equal(rec.revision, 3);
    assert.match(summaryLine(rec), /1\/3 elements accepted unchanged; final total 2\.5\/36/);
  });

  test('rejected draft needs no final scores and has null finalTotal', () => {
    const draft = makeDraft({ source: 'seed' });
    const rec = buildReviewRecord({ draft, issue: ISSUE, reviewerAccountId: 'a', now: NOW, input: { decision: 'rejected', comment: 'wrong page' } });
    assert.equal(rec.decision, 'rejected');
    assert.equal(rec.finalTotal, null);
    assert.equal(rec.source, 'seed');
    assert.equal(rec.comment, 'wrong page');
    assert.ok(rec.elements.every((e) => e.action === 'reject' && e.final_score === null));
    assert.match(summaryLine(rec), /rejected/);
  });

  test('summary ADF has the synthetic banner panel and no banned wording', () => {
    const draft = makeDraft();
    const rec = buildReviewRecord({
      draft,
      issue: ISSUE,
      reviewerAccountId: 'a',
      now: NOW,
      input: { elements: [
        { element_id: 'E01', action: 'accept' },
        { element_id: 'E02', action: 'adjust', final_score: 2 },
        { element_id: 'E03', action: 'accept' },
      ] },
    });
    const adf = buildSummaryAdf(rec, { transitioned: false });
    assert.equal(adf.type, 'doc');
    assert.equal(adf.content[0].type, 'panel');
    assert.equal(adf.content[0].attrs.panelType, 'note');
    const json = JSON.stringify(adf);
    assert.match(json, /Synthetic data/);
    assert.match(json, /E02 Diagonal cross: adjusted 1 → 2/);
    assert.match(json, /No transition/);
    assert.doesNotMatch(json.toLowerCase(), new RegExp(['dia', 'gnos'].join('')));
  });
});

function rec({ key, source = 'agent', decision = 'accepted_unchanged', els, agentTotal, finalTotal, assignedAt, reviewedAt }) {
  return {
    schema: 1,
    issueId: key.replace(/\D/g, ''),
    issueKey: key,
    source,
    decision,
    elements: els.map(([id, agent, final, action]) => ({ element_id: id, name: `Name ${id}`, agent_score: agent, final_score: final, action })),
    agentTotal,
    finalTotal,
    assignedAt,
    reviewedAt,
    revision: 1,
    synthetic: true,
  };
}

describe('dashboard metrics', () => {
  const records = [
    rec({
      key: 'CNST-1',
      els: [['E01', 2, 2, 'accept'], ['E02', 1, 1, 'accept']],
      agentTotal: 3, finalTotal: 3,
      assignedAt: '2026-12-01T10:00:00Z', reviewedAt: '2026-12-01T11:00:00Z',
    }),
    rec({
      key: 'CNST-2',
      decision: 'accepted_with_adjustments',
      els: [['E01', 2, 2, 'accept'], ['E02', 1, 0, 'adjust']],
      agentTotal: 3, finalTotal: 2,
      assignedAt: '2026-12-02T10:00:00Z', reviewedAt: '2026-12-02T13:00:00Z',
    }),
    rec({
      key: 'CNST-3',
      source: 'seed',
      decision: 'accepted_with_adjustments',
      els: [['E01', 1, 2, 'reject'], ['E02', 0.5, 0.5, 'accept']],
      agentTotal: 1.5, finalTotal: 2.5,
      assignedAt: '2026-12-03T10:00:00Z', reviewedAt: '2026-12-03T12:00:00Z',
    }),
    rec({
      key: 'CNST-4',
      decision: 'rejected',
      els: [['E01', 2, null, 'reject'], ['E02', 2, null, 'reject']],
      agentTotal: 4, finalTotal: null,
      assignedAt: '2026-12-04T10:00:00Z', reviewedAt: '2026-12-04T10:30:00Z',
    }),
    { junk: true },
    null,
  ];

  test('aggregates with seed records included', () => {
    const m = computeMetrics(records, { includeSeed: true });
    assert.equal(m.itemsScored, 4);
    assert.equal(m.seedCount, 1);
    assert.equal(m.agentCount, 3);
    assert.equal(m.rejectedCount, 1);
    assert.equal(m.draftRejectionRate, 0.25);
    // element-level stats exclude the rejected draft: 6 elements, 4 accepted
    assert.equal(m.elementsReviewed, 6);
    assert.equal(m.pctAcceptedUnchanged, 4 / 6);
    // |adj|: 0,0,0,1,1,0 → 2/6
    assert.ok(Math.abs(m.meanAbsAdjustment - 2 / 6) < 1e-9);
    // final - agent: 0, -1, +1 → 0
    assert.equal(m.meanTotalDelta, 0);
    // 1h, 3h, 2h, 0.5h
    assert.equal(m.avgAssignmentToApprovalMs, ((1 + 3 + 2 + 0.5) / 4) * 3600000);
    const e1 = m.elements.find((e) => e.element_id === 'E01');
    const e2 = m.elements.find((e) => e.element_id === 'E02');
    assert.equal(e1.pctAcceptedUnchanged, 2 / 3);
    assert.equal(e2.pctAcceptedUnchanged, 2 / 3);
    // tie on pct → higher mean |adj| first (both 1/3) → element id order
    assert.deepEqual(m.hardestElements.map((e) => e.element_id), ['E01', 'E02']);
    assert.deepEqual(m.recent.map((r) => r.issueKey), ['CNST-4', 'CNST-3', 'CNST-2', 'CNST-1']);
    assert.equal(m.recent[0].elementsUnchanged, null);
    assert.equal(m.recent[1].source, 'seed');
  });

  test('toggle excludes synthetic seed records', () => {
    const m = computeMetrics(records, { includeSeed: false });
    assert.equal(m.itemsScored, 3);
    assert.equal(m.seedCount, 1); // still reported so the UI can say how many are hidden
    assert.equal(m.pctAcceptedUnchanged, 3 / 4);
    assert.deepEqual(m.hardestElements.map((e) => e.element_id), ['E02']);
    assert.ok(m.recent.every((r) => r.source === 'agent'));
  });

  test('empty input is honest (nulls, not zeros)', () => {
    const m = computeMetrics([]);
    assert.equal(m.itemsScored, 0);
    assert.equal(m.pctAcceptedUnchanged, null);
    assert.equal(m.draftRejectionRate, null);
    assert.equal(m.meanAbsAdjustment, null);
    assert.equal(m.avgAssignmentToApprovalMs, null);
    assert.deepEqual(m.hardestElements, []);
  });

  test('formatters', () => {
    assert.equal(formatPct(0.756), '76%');
    assert.equal(formatPct(null), '—');
    assert.equal(formatSigned(1.25), '+1.3');
    assert.equal(formatSigned(-0.01), '0.0');
    assert.equal(formatSigned(-1), '-1.0');
    assert.equal(formatDuration(30 * 1000), '< 1 min');
    assert.equal(formatDuration(45 * 60000), '45 min');
    assert.equal(formatDuration(3 * 3600000), '3.0 h');
    assert.equal(formatDuration(72 * 3600000), '3.0 days');
  });
});
