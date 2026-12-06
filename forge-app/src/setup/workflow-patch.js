// Pure helpers that turn a "Bulk get workflows" response (POST /rest/api/3/workflows) into a
// "Bulk update workflows" request (POST /rest/api/3/workflows/update) that ADDS the two Constellate
// statuses plus a GLOBAL transition to each ("any status can move here").
//
// Why GLOBAL transitions? They need no links from specific statuses, so we never have to guess the
// shape of an existing workflow, and nothing is removed — existing statuses/transitions are copied
// through unchanged, so no status migration is needed.
//
// Shapes follow the Jira Cloud v3 OpenAPI spec: WorkflowReadResponse, WorkflowUpdateRequest,
// WorkflowUpdate, WorkflowStatusUpdate, StatusLayoutUpdate, TransitionUpdateDTO.

export const REQUIRED_STATUSES = [
  {
    name: 'Needs Clinician Review',
    statusCategory: 'IN_PROGRESS',
    description: 'Constellate: a draft score is waiting for clinician review.',
  },
  {
    name: 'Scored',
    statusCategory: 'DONE',
    description: 'Constellate: the clinician review has been recorded.',
  },
];

const lower = (s) => String(s || '').trim().toLowerCase();

// Keys accepted by TransitionUpdateDTO — anything else from the read response is dropped.
const TRANSITION_KEYS = [
  'actions', 'conditions', 'customIssueEventId', 'description', 'id', 'links', 'name',
  'properties', 'toStatusReference', 'transitionScreen', 'triggers', 'type', 'validators',
];

function pick(obj, keys) {
  const out = {};
  for (const k of keys) if (obj[k] !== undefined && obj[k] !== null) out[k] = obj[k];
  return out;
}

/** Map statusReference -> status details (name, category, id) from the read response. */
export function statusIndex(readResponse) {
  const idx = new Map();
  for (const s of readResponse?.statuses || []) idx.set(String(s.statusReference ?? s.id), s);
  return idx;
}

/**
 * For one workflow, which required statuses are missing, and which exist but have no transition
 * leading to them. Returns { missing: [required...], unreachable: [{required, statusReference}] }.
 */
export function analyzeWorkflow(readResponse, workflow, required = REQUIRED_STATUSES) {
  const idx = statusIndex(readResponse);
  const present = new Map(); // lower(name) -> statusReference
  for (const ws of workflow.statuses || []) {
    const s = idx.get(String(ws.statusReference));
    if (s) present.set(lower(s.name), String(ws.statusReference));
  }
  const targets = new Set((workflow.transitions || []).map((t) => String(t.toStatusReference)));
  const missing = [];
  const unreachable = [];
  for (const r of required) {
    const ref = present.get(lower(r.name));
    if (!ref) missing.push(r);
    else if (!targets.has(ref)) unreachable.push({ required: r, statusReference: ref });
  }
  return { missing, unreachable };
}

function nextTransitionIds(transitions, count) {
  const nums = transitions.map((t) => parseInt(t.id, 10)).filter((n) => Number.isFinite(n));
  // Jira's own ids look like 1, 11, 21, 31 … so continue that pattern above the current maximum.
  const next = Math.floor((nums.length ? Math.max(...nums) : 0) / 10) * 10 + 11;
  const ids = [];
  for (let i = 0; i < count; i++) ids.push(String(next + i * 10));
  return ids;
}

/**
 * Build the WorkflowUpdateRequest.
 *  additions: [{ name, statusCategory, description, statusReference, id? }]
 *      statusReference must be a fresh UUID for team-managed (PROJECT-scoped) workflows, or the
 *      existing global status id for company-managed workflows (then pass id too).
 *  reachTargets: [{ name, statusReference }] existing statuses that only need a GLOBAL transition.
 */
export function buildWorkflowUpdate({ readResponse, workflow, additions = [], reachTargets = [] }) {
  const idx = statusIndex(readResponse);

  // 1) Top-level statuses: every status the workflow already uses + the new ones.
  const statuses = [];
  for (const ws of workflow.statuses || []) {
    const s = idx.get(String(ws.statusReference));
    if (!s) continue;
    statuses.push(
      pick(
        { id: s.id, name: s.name, statusCategory: s.statusCategory, statusReference: String(ws.statusReference), description: s.description || '' },
        ['id', 'name', 'statusCategory', 'statusReference', 'description']
      )
    );
  }
  for (const a of additions) {
    statuses.push(pick(a, ['id', 'name', 'statusCategory', 'statusReference', 'description']));
  }

  // 2) Workflow status layouts: copy existing, add new ones to the right of the diagram.
  const xs = (workflow.statuses || []).map((s) => Number(s.layout?.x)).filter(Number.isFinite);
  const ys = (workflow.statuses || []).map((s) => Number(s.layout?.y)).filter(Number.isFinite);
  let x = (xs.length ? Math.max(...xs) : 0) + 220;
  const y = ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : 0;
  const layouts = (workflow.statuses || []).map((s) =>
    pick({ statusReference: String(s.statusReference), layout: s.layout, properties: s.properties || {}, approvalConfiguration: s.approvalConfiguration }, [
      'statusReference', 'layout', 'properties', 'approvalConfiguration',
    ])
  );
  for (const a of additions) {
    layouts.push({ statusReference: a.statusReference, layout: { x, y }, properties: {} });
    x += 220;
  }

  // 3) Transitions: copy existing, add one GLOBAL transition per new / unreachable status.
  const existing = (workflow.transitions || []).map((t) => pick(t, TRANSITION_KEYS));
  const targets = [...additions.map((a) => ({ name: a.name, statusReference: a.statusReference })), ...reachTargets];
  const ids = nextTransitionIds(existing, targets.length);
  const added = targets.map((t, i) => ({
    id: ids[i],
    name: t.name,
    description: 'Added by Constellate Setup',
    toStatusReference: t.statusReference,
    type: 'GLOBAL',
    links: [],
    actions: [],
    validators: [],
    triggers: [],
    properties: {},
  }));

  const wf = pick(
    {
      id: workflow.id,
      version: workflow.version,
      description: workflow.description,
      startPointLayout: workflow.startPointLayout,
      loopedTransitionContainerLayout: workflow.loopedTransitionContainerLayout,
    },
    ['id', 'version', 'description', 'startPointLayout', 'loopedTransitionContainerLayout']
  );
  wf.statuses = layouts;
  wf.transitions = [...existing, ...added];
  wf.changeSummary = `Constellate Setup: add ${targets.map((t) => t.name).join(' and ')}`;
  return { statuses, workflows: [wf] };
}

/** Manual checklist shown when the statuses can't be added automatically. */
export function statusChecklist(projectKey) {
  return [
    `Open Project settings → Workflows for ${projectKey} (or Space settings → Work types → Edit workflow for a team-managed space).`,
    'Add a status "Needs Clinician Review" (category: In progress) and allow all statuses to transition to it.',
    'Add a status "Scored" (category: Done) and allow all statuses to transition to it.',
    'Apply it to both the Task and Subtask work types, then Publish / Update workflow.',
    'Without these statuses the app still works: it falls back to "In Review"/"Review" and "Done", or adds the label constellate-needs-review.',
  ];
}
