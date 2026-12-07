// Unit tests for the pure setup helpers: workflow patching and the multipart fallback.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeWorkflow, buildWorkflowUpdate, REQUIRED_STATUSES, statusChecklist } from '../src/setup/workflow-patch.js';

// Shape of POST /rest/api/3/workflows (Bulk get workflows) for a simple 3-status workflow.
const readResponse = {
  statuses: [
    { id: '1', name: 'To Do', statusCategory: 'TODO', statusReference: '1', description: '' },
    { id: '3', name: 'In Progress', statusCategory: 'IN_PROGRESS', statusReference: '3' },
    { id: '10001', name: 'Done', statusCategory: 'DONE', statusReference: '10001' },
  ],
  workflows: [],
};
const workflow = {
  id: 'wf-1',
  name: 'Software Simplified Workflow for Project CNST',
  version: { id: 'v-1', versionNumber: 3 },
  scope: { type: 'GLOBAL' },
  startPointLayout: { x: -100, y: -150 },
  statuses: [
    { statusReference: '1', layout: { x: 0, y: 0 }, properties: {} },
    { statusReference: '3', layout: { x: 200, y: 0 }, properties: {} },
    { statusReference: '10001', layout: { x: 400, y: 0 }, properties: null },
  ],
  transitions: [
    { id: '1', name: 'Create', toStatusReference: '1', type: 'INITIAL', links: [], conditions: null, actions: [] },
    { id: '11', name: 'To Do', toStatusReference: '1', type: 'GLOBAL', links: [] },
    { id: '21', name: 'In Progress', toStatusReference: '3', type: 'GLOBAL', links: [] },
    { id: '31', name: 'Done', toStatusReference: '10001', type: 'GLOBAL', links: [] },
  ],
};

test('analyzeWorkflow finds missing and unreachable statuses', () => {
  const a = analyzeWorkflow(readResponse, workflow);
  assert.deepEqual(a.missing.map((m) => m.name), ['Needs Clinician Review', 'Scored']);
  assert.deepEqual(a.unreachable, []);

  const rr = { statuses: [...readResponse.statuses, { id: '50', name: 'scored', statusCategory: 'DONE', statusReference: '50' }] };
  const wf = { ...workflow, statuses: [...workflow.statuses, { statusReference: '50', layout: { x: 1, y: 1 } }] };
  const b = analyzeWorkflow(rr, wf);
  assert.deepEqual(b.missing.map((m) => m.name), ['Needs Clinician Review']);
  assert.deepEqual(b.unreachable.map((u) => u.statusReference), ['50']);
});

test('buildWorkflowUpdate adds statuses + GLOBAL transitions and keeps everything else', () => {
  const additions = [
    { ...REQUIRED_STATUSES[0], statusReference: 'uuid-a' },
    { ...REQUIRED_STATUSES[1], id: '10100', statusReference: '10100' },
  ];
  const req = buildWorkflowUpdate({ readResponse, workflow, additions });
  assert.equal(req.workflows.length, 1);
  const wf = req.workflows[0];
  assert.equal(wf.id, 'wf-1');
  assert.deepEqual(wf.version, { id: 'v-1', versionNumber: 3 });
  // Top-level statuses: 3 existing + 2 new, with the fields WorkflowStatusUpdate requires.
  assert.equal(req.statuses.length, 5);
  for (const s of req.statuses) for (const k of ['name', 'statusCategory', 'statusReference']) assert.ok(s[k], `${k} missing`);
  assert.equal(req.statuses.find((s) => s.statusReference === 'uuid-a').id, undefined);
  assert.equal(req.statuses.find((s) => s.statusReference === '10100').id, '10100');
  // Layouts: properties always present (required by StatusLayoutUpdate).
  assert.equal(wf.statuses.length, 5);
  assert.ok(wf.statuses.every((s) => s.properties && typeof s.properties === 'object'));
  // Transitions: existing kept (nulls dropped), two GLOBAL added with fresh ids.
  assert.equal(wf.transitions.length, 6);
  assert.equal('conditions' in wf.transitions[0], false);
  const added = wf.transitions.slice(4);
  assert.deepEqual(added.map((t) => t.type), ['GLOBAL', 'GLOBAL']);
  assert.deepEqual(added.map((t) => t.toStatusReference), ['uuid-a', '10100']);
  assert.deepEqual(added.map((t) => t.id), ['41', '51']);
  assert.match(wf.changeSummary, /Needs Clinician Review and Scored/);
});

test('reach-only patch adds a transition without new statuses', () => {
  const req = buildWorkflowUpdate({ readResponse, workflow, reachTargets: [{ name: 'Done', statusReference: '10001' }] });
  assert.equal(req.statuses.length, 3);
  assert.equal(req.workflows[0].transitions.length, 5);
});

test('status checklist names the statuses and the fallback behaviour', () => {
  const items = statusChecklist('CNST').join(' ');
  assert.match(items, /Needs Clinician Review/);
  assert.match(items, /Scored/);
  assert.match(items, /fall/);
});

test('multipart fallback body has the file part named "file"', async () => {
  const { buildMultipart } = await import('../src/seed/attachments.js').catch(() => ({}));
  if (!buildMultipart) return; // @forge/api not resolvable outside the Forge app folder
  const { body, contentType } = buildMultipart('a.png', Buffer.from([1, 2, 3]), 'image/png', 'BOUNDARY');
  assert.equal(contentType, 'multipart/form-data; boundary=BOUNDARY');
  const text = body.toString('latin1');
  assert.match(text, /^--BOUNDARY\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\nContent-Type: image\/png\r\n\r\n\x01\x02\x03\r\n--BOUNDARY--\r\n$/);
});
