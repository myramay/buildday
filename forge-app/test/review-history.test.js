// "Check these first": per-element review history and the check-first selection (pure),
// plus the getElementHistory resolver's permission model (module mocks).
import { test, describe, mock } from 'node:test';
import assert from 'node:assert/strict';
import {
  CHECK_FIRST,
  computeElementHistory,
  computeMetrics,
  isHistoryCheckFirst,
  selectCheckFirst,
} from '../src/review/metrics.js';

const canMock = typeof mock.module === 'function';

/** A review record (contracts §5). `actions` maps element_id → 'accept' | 'adjust' | 'reject'. */
function rec(issueId, actions, { decision, source = 'agent' } = {}) {
  const elements = Object.entries(actions).map(([element_id, action]) => ({
    element_id,
    name: `Element ${element_id}`,
    agent_score: 2,
    agent_confidence: 0.9,
    final_score: decision === 'rejected' ? null : action === 'accept' ? 2 : 1,
    action,
  }));
  const anyChange = elements.some((e) => e.action !== 'accept');
  return {
    schema: 1,
    issueId: String(issueId),
    issueKey: `CNST-${issueId}`,
    source,
    decision: decision || (anyChange ? 'accepted_with_adjustments' : 'accepted_unchanged'),
    elements,
    agentTotal: 4,
    finalTotal: decision === 'rejected' ? null : 3,
  };
}

describe('computeElementHistory', () => {
  const records = [
    rec(1, { E01: 'adjust', E02: 'accept' }),
    rec(2, { E01: 'reject', E02: 'accept' }),
    rec(3, { E01: 'accept', E02: 'accept' }, { source: 'seed' }),
    rec(4, { E01: 'adjust', E02: 'adjust' }), // the current work item
    rec(5, { E01: 'reject', E02: 'reject' }, { decision: 'rejected' }), // whole draft rejected
    { schema: 2, issueKey: 'CNST-6', elements: [] }, // invalid, skipped
  ];

  test('counts past reviews per element and the adjust/reject share, excluding the current item', () => {
    const h = computeElementHistory(records, { excludeIssueId: '4', excludeIssueKey: 'CNST-4' });
    assert.equal(h.reviews, 3);
    assert.deepEqual(h.elements.E01, {
      element_id: 'E01',
      name: 'Element E01',
      reviewed: 3,
      adjusted: 1,
      rejected: 1,
      changed: 2,
      changedRate: 2 / 3,
    });
    assert.equal(h.elements.E02.reviewed, 3);
    assert.equal(h.elements.E02.changed, 0);
    assert.equal(h.elements.E02.changedRate, 0);
  });

  test('excludes the current item by id even if the key differs, and by key alone', () => {
    assert.equal(computeElementHistory(records, { excludeIssueId: 4 }).elements.E01.reviewed, 3);
    assert.equal(computeElementHistory(records, { excludeIssueKey: 'CNST-4' }).elements.E01.reviewed, 3);
    assert.equal(computeElementHistory(records, {}).elements.E01.reviewed, 4);
  });

  test('rejected drafts do not count as element history (same rule as the dashboard)', () => {
    const h = computeElementHistory([rec(5, { E01: 'reject' }, { decision: 'rejected' })]);
    assert.equal(h.reviews, 0);
    assert.deepEqual(h.elements, {});
  });

  test('empty or missing input gives empty history', () => {
    assert.deepEqual(computeElementHistory(undefined), { reviews: 0, elements: {} });
    assert.deepEqual(computeElementHistory([]), { reviews: 0, elements: {} });
  });
});

describe('isHistoryCheckFirst thresholds', () => {
  test('needs n ≥ 3 and an adjust/reject rate ≥ 25%', () => {
    assert.equal(CHECK_FIRST.minReviews, 3);
    assert.equal(CHECK_FIRST.minChangedRate, 0.25);
    assert.equal(CHECK_FIRST.lowConfidence, 0.7);
    assert.equal(isHistoryCheckFirst(3, 0.25), true);
    assert.equal(isHistoryCheckFirst(4, 0.25), true);
    assert.equal(isHistoryCheckFirst(2, 1), false);
    assert.equal(isHistoryCheckFirst(10, 0.2), false);
    assert.equal(isHistoryCheckFirst(10, null), false);
    assert.equal(isHistoryCheckFirst(undefined, 0.5), false);
  });
});

describe('selectCheckFirst', () => {
  const draft = [
    { element_id: 'E01', name: 'Base rectangle', confidence: 0.95 },
    { element_id: 'E02', name: 'Diagonal cross', confidence: 0.61 },
    { element_id: 'E03', name: 'Horizontal midline', confidence: 0.9 },
    { element_id: 'E04', name: 'Vertical midline', confidence: 0.5 },
    { element_id: 'E05', name: 'Small square', confidence: 0.69 },
  ];
  const history = {
    reviews: 5,
    elements: {
      E01: { element_id: 'E01', reviewed: 5, adjusted: 2, rejected: 0, changed: 2, changedRate: 0.4 },
      E02: { element_id: 'E02', reviewed: 2, adjusted: 2, rejected: 0, changed: 2, changedRate: 1 }, // n < 3
      E03: { element_id: 'E03', reviewed: 5, adjusted: 1, rejected: 0, changed: 1, changedRate: 0.2 }, // < 25%
      E04: { element_id: 'E04', reviewed: 4, adjusted: 1, rejected: 1, changed: 2, changedRate: 0.5 },
    },
  };

  test('selects by history (n ≥ 3, ≥ 25%) or low confidence (< 0.7), with readable reasons', () => {
    const out = selectCheckFirst(draft, history);
    assert.deepEqual(
      out.map((x) => x.element_id),
      ['E04', 'E01', 'E02', 'E05'], // both reasons first, then highest rate, then lowest confidence
    );
    const byId = Object.fromEntries(out.map((x) => [x.element_id, x]));
    assert.deepEqual(byId.E01.reasons, [{ kind: 'history', text: 'Clinicians adjusted this in 2 of 5 past reviews' }]);
    assert.deepEqual(byId.E02.reasons, [{ kind: 'confidence', text: 'Low agent confidence (61%)' }]);
    assert.deepEqual(byId.E04.reasons, [
      { kind: 'history', text: 'Clinicians adjusted or rejected this in 2 of 4 past reviews' },
      { kind: 'confidence', text: 'Low agent confidence (50%)' },
    ]);
    assert.equal(byId.E03, undefined);
  });

  test('without history (unavailable or too few reviews) only low confidence counts', () => {
    for (const h of [null, undefined, { reviews: 0, elements: {} }]) {
      const out = selectCheckFirst(draft, h);
      assert.deepEqual(out.map((x) => x.element_id), ['E04', 'E02', 'E05']);
      assert.ok(out.every((x) => x.reasons.every((r) => r.kind === 'confidence')));
    }
  });

  test('confidence of exactly 0.7 or missing confidence is not flagged', () => {
    const out = selectCheckFirst([{ element_id: 'E01', confidence: 0.7 }, { element_id: 'E02' }], null);
    assert.deepEqual(out, []);
  });

  test('is guidance only: does not mutate the draft or the history', () => {
    const d = structuredClone(draft);
    const h = structuredClone(history);
    selectCheckFirst(d, h);
    assert.deepEqual(d, draft);
    assert.deepEqual(h, history);
  });

  test('end to end with computeElementHistory', () => {
    const records = [1, 2, 3, 4].map((i) => rec(i, { E01: i <= 2 ? 'adjust' : 'accept', E03: 'accept' }));
    const h = computeElementHistory(records, { excludeIssueId: '99' });
    const out = selectCheckFirst(
      [
        { element_id: 'E01', name: 'Base rectangle', confidence: 0.9 },
        { element_id: 'E03', name: 'Horizontal midline', confidence: 0.9 },
      ],
      h,
    );
    assert.deepEqual(out.map((x) => x.reasons[0].text), ['Clinicians adjusted this in 2 of 4 past reviews']);
  });
});

describe('dashboard: elements clinicians adjust most', () => {
  test('computeMetrics adds per-element change counts, decision counts and adjustedMost', () => {
    const records = [
      rec(1, { E01: 'adjust', E02: 'accept', E03: 'accept' }),
      rec(2, { E01: 'reject', E02: 'adjust', E03: 'accept' }),
      rec(3, { E01: 'adjust', E02: 'accept', E03: 'accept' }),
      rec(4, { E01: 'accept' }, { decision: 'rejected' }),
    ];
    const m = computeMetrics(records);
    assert.deepEqual(m.decisionCounts, { accepted_unchanged: 0, accepted_with_adjustments: 3, rejected: 1 });
    const e01 = m.elements.find((e) => e.element_id === 'E01');
    assert.equal(e01.adjusted, 2);
    assert.equal(e01.rejected, 1);
    assert.equal(e01.changed, 3);
    assert.equal(e01.pctChanged, 1);
    assert.equal(e01.checkFirst, true);
    assert.equal(m.elements.find((e) => e.element_id === 'E02').checkFirst, true); // 1 of 3 ≥ 25%
    assert.deepEqual(m.adjustedMost.map((e) => e.element_id), ['E01', 'E02']); // E03 never changed
  });
});

// ---------------------------------------------------------------- resolver (permission model)
const store = new Map();
const kvsMock = {
  kvs: {
    get: async (k) => store.get(k),
    set: async (k, v) => void store.set(k, v),
    query() {
      let prefix = '';
      return {
        where(_p, cond) { prefix = cond.prefix; return this; },
        limit() { return this; },
        cursor() { return this; },
        getMany: async () => ({ results: [...store.entries()].filter(([k]) => k.startsWith(prefix)).map(([key, value]) => ({ key, value })) }),
      };
    },
  },
  WhereConditions: { beginsWith: (prefix) => ({ prefix }) },
};
const calls = [];
let userStatus = 200;
const res = (status, data) => ({ ok: status < 300, status, json: async () => data });
const route = (strings, ...vals) => strings.reduce((acc, s, i) => acc + s + (i < vals.length ? encodeURIComponent(vals[i]) : ''), '');
const apiDefault = {
  asUser: () => ({
    requestJira: async (p) => {
      calls.push(['user', p]);
      return userStatus === 200 ? res(200, { id: '10045', key: 'CNST-12', fields: { labels: [] } }) : res(userStatus, {});
    },
  }),
  asApp: () => ({
    requestJira: async (p) => {
      calls.push(['app', p]);
      return res(200, { id: '10045', key: 'CNST-12', fields: { labels: [] } });
    },
  }),
};
class FakeResolver {
  constructor() { this.fns = {}; }
  define(k, f) { this.fns[k] = f; }
  getDefinitions() { return this.fns; }
}

describe('getElementHistory resolver', { skip: !canMock && 'needs --experimental-test-module-mocks' }, () => {
  const ctx = (key, accountId = 'acc-1') => ({ accountId, extension: key ? { issue: { key } } : { type: 'jira:globalPage' } });
  let getElementHistory;
  let definitions;
  let dashboardDefinitions;

  test('setup mocks', async () => {
    mock.module('@forge/kvs', { exports: kvsMock });
    mock.module('@forge/api', { exports: { default: apiDefault, route } });
    mock.module('@forge/resolver', { exports: { default: FakeResolver } });
    ({ getElementHistory, definitions, dashboardDefinitions } = await import('../src/review/resolver.js'));
    store.set('review:10045', rec(10045, { E01: 'adjust' })); // own record → excluded
    store.set('review:1', rec(1, { E01: 'adjust' }));
    store.set('review:2', rec(2, { E01: 'accept' }));
    store.set('review:3', rec(3, { E01: 'reject' }));
  });

  test('is defined only on the panel resolver', () => {
    assert.equal(typeof definitions.getElementHistory, 'function');
    assert.equal(dashboardDefinitions.getElementHistory, undefined);
  });

  test('returns history over other items, read as the user', async () => {
    calls.length = 0;
    userStatus = 200;
    const r = await getElementHistory({ payload: { issueKey: 'CNST-12' }, context: ctx('CNST-12') });
    assert.equal(r.ok, true);
    assert.deepEqual(r.thresholds, { minReviews: 3, minChangedRate: 0.25, lowConfidence: 0.7 });
    assert.equal(r.history.reviews, 3);
    assert.equal(r.history.elements.E01.reviewed, 3);
    assert.equal(r.history.elements.E01.changed, 2);
    assert.deepEqual(calls.map((c) => c[0]), ['user']);
  });

  test('refuses without a signed issue context or with a mismatched key', async () => {
    const a = await getElementHistory({ payload: { issueKey: 'CNST-12' }, context: ctx(null) });
    assert.equal(a.error.code, 'NO_ISSUE');
    const b = await getElementHistory({ payload: { issueKey: 'CNST-99' }, context: ctx('CNST-12') });
    assert.equal(b.error.code, 'ISSUE_MISMATCH');
  });

  test('401/403 surfaces as FORBIDDEN with no app-level fallback', async () => {
    for (const status of [401, 403]) {
      calls.length = 0;
      userStatus = status;
      const r = await getElementHistory({ payload: {}, context: ctx('CNST-12') });
      assert.equal(r.ok, false);
      assert.equal(r.error.code, 'FORBIDDEN');
      assert.deepEqual(calls.map((c) => c[0]), ['user']);
    }
    userStatus = 200;
  });

  test('refuses without a signed-in user', async () => {
    const r = await getElementHistory({ payload: {}, context: ctx('CNST-12', null) });
    assert.equal(r.error.code, 'NO_USER');
  });
});
