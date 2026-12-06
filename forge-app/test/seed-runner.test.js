// End-to-end test of the seeding runner against an in-memory fake Jira + KVS.
// Needs module mocking: node --test --experimental-test-module-mocks test/
// (skipped automatically when the flag is not set).
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

const canMock = typeof mock.module === 'function';

// ---------------------------------------------------------------- fake KVS
const store = new Map();
const kvsMock = {
  kvs: {
    get: async (k) => (store.has(k) ? structuredClone(store.get(k)) : undefined),
    set: async (k, v) => void store.set(k, structuredClone(v)),
    delete: async (k) => void store.delete(k),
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

// ---------------------------------------------------------------- fake Jira
const issues = new Map(); // key -> issue
let nextId = 10000;
const calls = [];
const json = (status, data) => ({
  ok: status < 300,
  status,
  text: async () => (data === undefined ? '' : JSON.stringify(data)),
  json: async () => data,
});
const STATUSES = ['To Do', 'In Progress', 'Needs Clinician Review', 'Scored', 'Done'];

async function fakeJira(path, init = {}) {
  const method = init.method || 'GET';
  const url = new URL(path, 'https://x.test');
  const p = decodeURIComponent(url.pathname);
  calls.push(`${method} ${p}`);
  const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
  let m;
  if ((m = p.match(/^\/rest\/api\/3\/issue\/createmeta\/(\w+)\/issuetypes$/)))
    return json(200, { issueTypes: [{ id: '1', name: 'Task', subtask: false }, { id: '2', name: 'Subtask', subtask: true }] });
  if (p === '/rest/api/3/issue' && method === 'POST') {
    const id = String(nextId++);
    const key = `CNST-${id - 9999}`;
    const parent = body.fields.parent?.key ? issues.get(body.fields.parent.key) : null;
    issues.set(key, { id, key, fields: { ...body.fields, status: 'To Do', parent: parent ? { id: parent.id, key: parent.key } : undefined, attachment: [] }, properties: Object.fromEntries((body.properties || []).map((x) => [x.key, x.value])), comments: [] });
    return json(201, { id, key });
  }
  if ((m = p.match(/^\/rest\/api\/3\/issue\/([\w-]+)\/attachments$/))) {
    const is = issues.get(m[1]);
    assert.equal(init.headers['X-Atlassian-Token'], 'no-check');
    const file = body.get('file');
    const att = { id: String(nextId++), filename: file.name, size: file.size };
    is.fields.attachment.push(att);
    return json(200, [att]);
  }
  if ((m = p.match(/^\/rest\/api\/3\/issue\/([\w-]+)\/transitions$/))) {
    const is = issues.get(m[1]);
    if (method === 'GET') return json(200, { transitions: STATUSES.map((s, i) => ({ id: String(i + 1), name: s, to: { name: s } })) });
    is.fields.status = STATUSES[Number(body.transition.id) - 1];
    return json(204);
  }
  if ((m = p.match(/^\/rest\/api\/3\/issue\/([\w-]+)\/properties\/([\w.]+)$/))) {
    issues.get(m[1]).properties[m[2]] = body;
    return json(200, {});
  }
  if ((m = p.match(/^\/rest\/api\/3\/issue\/([\w-]+)\/comment$/))) {
    issues.get(m[1]).comments.push(body.body);
    return json(201, {});
  }
  if ((m = p.match(/^\/rest\/api\/3\/issue\/([\w-]+)\/assignee$/))) return json(204);
  if (p === '/rest/api/3/field') return json(200, [{ id: 'customfield_1', name: 'Constellate Draft Score' }]);
  if (p.startsWith('/rest/api/3/app/field/')) return json(204);
  if (p === '/rest/api/3/search/jql') {
    const list = [...issues.values()].filter((i) => i.fields.labels.includes('synthetic'));
    return json(200, { issues: list.slice(0, 25).map((i) => ({ id: i.id, key: i.key, fields: { parent: i.fields.parent } })) });
  }
  if ((m = p.match(/^\/rest\/api\/3\/issue\/([\w-]+)$/))) {
    const is = issues.get(m[1]) || [...issues.values()].find((i) => i.id === m[1]);
    if (!is) return json(404, { errorMessages: ['not found'] });
    if (method === 'DELETE') {
      for (const [k, v] of issues) if (v.fields.parent?.id === is.id) issues.delete(k);
      issues.delete(is.key);
      return json(204);
    }
    if (method === 'PUT') {
      for (const op of body.update?.labels || []) if (op.add) is.fields.labels.push(op.add);
      return json(204);
    }
    return json(200, { id: is.id, key: is.key, fields: is.fields });
  }
  return json(404, { errorMessages: [`fake jira: no route ${method} ${p}`] });
}

const route = (strings, ...vals) => strings.reduce((acc, s, i) => acc + s + (i < vals.length ? encodeURIComponent(vals[i]) : ''), '');
const requester = { requestJira: fakeJira, requestConfluence: async () => json(401, {}) };
const apiMock = { default: { asUser: () => requester, asApp: () => requester }, route };

test('seed runner loads all 8 synthetic cases, then removes them', { skip: !canMock && 'needs --experimental-test-module-mocks' }, async () => {
  mock.module('@forge/kvs', { exports: kvsMock });
  mock.module('@forge/api', { exports: { default: apiMock.default, route } });
  const { runSeedStep, seedSummary, runRemoveStep, seedStates } = await import('../src/seed/runner.js');
  const { KVS } = await import('../src/shared/constants.js');

  store.set(KVS.projectKey, 'CNST');
  const { steps, problems } = seedSummary();
  assert.deepEqual(problems, []);
  for (const s of steps) {
    let r;
    let n = 0;
    do {
      r = await runSeedStep({ index: s.index, accountId: 'acc-admin' });
      n++;
    } while (r.again && n < 5);
    assert.ok(r.ok, `step ${s.index} failed: ${JSON.stringify(r.lines)}`);
  }
  assert.equal(issues.size, 8 * 5, '8 cases x (case + 4 child items)');
  const all = [...issues.values()];
  assert.ok(all.every((i) => i.fields.labels.includes('synthetic')));

  const score = (ref) => all.find((i) => i.fields.summary === `Score: Complex Figure — ${ref}`);
  // Scoring pending: drawing attached, no draft, still To Do.
  assert.equal(score('SYN-0003').fields.attachment.length, 1);
  assert.equal(score('SYN-0003').properties['constellate.draftScore'], undefined);
  assert.equal(score('SYN-0003').fields.status, 'To Do');
  // Needs review: drawing + annotated, draft property (seed), status.
  const nr = score('SYN-0005');
  assert.equal(nr.fields.attachment.length, 2);
  assert.ok(nr.fields.attachment.some((a) => a.filename.startsWith('constellate-annotated-')));
  assert.equal(nr.properties['constellate.draftScore'].source, 'seed');
  assert.equal(nr.fields.status, 'Needs Clinician Review');
  assert.ok(nr.fields.labels.includes('constellate-drafted'));
  // Complete: review record + Scored.
  const done = score('SYN-0007');
  assert.equal(done.fields.status, 'Scored');
  const rec = store.get(KVS.review(done.id));
  assert.equal(rec.source, 'seed');
  assert.equal(rec.issueKey, done.key);
  // Case property + forms.
  const c2 = all.find((i) => i.fields.summary.startsWith('Evaluation case — SYN-0002'));
  assert.equal(c2.properties['constellate.case'].teacherFormStatus, 'missing');
  assert.equal(all.find((i) => i.fields.summary === 'Parent rating scale — SYN-0002').fields.status, 'Done');
  assert.equal(all.find((i) => i.fields.summary === 'Teacher rating scale — SYN-0002').fields.status, 'To Do');

  // Idempotent: re-running a step creates nothing new.
  const before = issues.size;
  await runSeedStep({ index: 0, accountId: 'acc-admin' });
  await runSeedStep({ index: 15, accountId: 'acc-admin' });
  assert.equal(issues.size, before);
  assert.equal((await seedStates()).filter((s) => s.finished).length, 8);

  // A non-seed review record for a synthetic issue is removed with the issue; unrelated records stay.
  store.set('review:99999', { source: 'agent' });
  let r;
  let n = 0;
  do {
    r = await runRemoveStep();
    n++;
  } while (!r.done && n < 10);
  assert.ok(r.done, JSON.stringify(r.lines));
  assert.equal(issues.size, 0);
  assert.equal([...store.keys()].filter((k) => k.startsWith('seed:case:')).length, 0);
  assert.equal([...store.values()].filter((v) => v?.source === 'seed').length, 0);
  assert.ok(store.has('review:99999'));
});
