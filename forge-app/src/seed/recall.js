// Optional setup step: add recall trials (immediate and delayed recall of the same figure) to the
// demo cases. For each seeded case that has a complex-figure copy drawing, create the two recall work
// items and attach the same synthetic child's recall drawings (scripts/build-recall-data.py).
// Nothing is scored here: assign the items to the Constellate Scoring Agent to score them live.
// Progress lives in the case's seed record (seed:case:{childRef}, `children.recallImmediate|Delayed`),
// so the step can be re-run safely; "Remove demo data" removes these items too (label `synthetic`).
import { kvs } from '@forge/kvs';
import { route } from '@forge/api';
import seedData from './generated/seed-data.js';
import recallData from './generated/recall-data.js';
import { adfBullets, adfDoc, buildIssuePayload, seedStateKey } from './plan.js';
import { uploadAttachment, findAttachment } from './attachments.js';
import { LABELS, RECALL_ITEMS } from '../shared/constants.js';
import { jira, errorText, ok, warn, fail, info } from '../setup/http.js';
import { getProjectKey, getSetup } from '../setup/config.js';
import { getIssueTypes } from '../setup/project.js';

const SYNTHETIC_NOTE = {
  type: 'panel',
  attrs: { panelType: 'note' },
  content: [{ type: 'paragraph', content: [{ type: 'text', text: '🧪 Synthetic demo data — no real child or family information.' }] }],
};

/** Demo cases that get recall trials: the ones whose copy drawing has generated recall drawings. Pure. */
export function recallCases(data = seedData, recall = recallData) {
  return (data.cases || [])
    .filter((c) => c.drawing?.sampleId && recall.bySample?.[c.drawing.sampleId])
    .map((c) => ({ childRef: c.childRef, sampleId: c.drawing.sampleId }));
}

export function recallPlan() {
  const cases = recallCases();
  return { ok: true, steps: cases.length, cases };
}

/** Work-item fields for one recall item of one case. Pure. */
export function recallItemPayload({ projectKey, subtaskTypeId, caseKey, childRef, item }) {
  const verb = item.trial === 'immediate' ? 'a few minutes after copying it' : 'about 30 minutes later, without warning';
  return buildIssuePayload({
    projectKey,
    issueTypeId: subtaskTypeId,
    summary: item.summary(childRef),
    labels: [item.label, LABELS.synthetic],
    parentKey: caseKey,
    description: adfDoc(
      SYNTHETIC_NOTE,
      adfBullets([
        `The child drew the same figure from memory ${verb}. Synthetic drawing attached.`,
        'Assign this work item to the Constellate Scoring Agent to get a draft score for clinician review.',
        'The Constellate Review panel shows the recall profile: copy, immediate and delayed recall side by side.',
      ]),
    ),
  });
}

async function subtaskTypeId(projectKey) {
  const setup = await getSetup();
  const t = setup.project?.key === projectKey ? setup.project.issueTypes : null;
  if (t?.subtaskId) return t.subtaskId;
  const fresh = await getIssueTypes(projectKey);
  return fresh.ok ? fresh.subtaskId : null;
}

/** One case per call (stays well inside the 25 s function limit). */
export async function runRecallStep({ index }) {
  const lines = [];
  const cases = recallCases();
  const c = cases[index];
  if (!c) return { ok: false, lines: [fail(`No demo case at position ${index + 1}.`)] };
  const state = await kvs.get(seedStateKey(c.childRef));
  if (!state?.caseKey) {
    return { ok: true, done: true, lines: [warn(`${c.childRef}: load the synthetic demo data first, then add recall trials.`)] };
  }
  const projectKey = await getProjectKey();
  const typeId = await subtaskTypeId(projectKey);
  if (!typeId) return { ok: false, lines: [fail('Could not find the sub-task work type for the project.')] };
  const drawings = recallData.bySample[c.sampleId];
  state.children = state.children || {};

  for (const item of RECALL_ITEMS) {
    let child = state.children[item.kind];
    if (child?.key) {
      const exists = await jira(route`/rest/api/3/issue/${child.key}?fields=summary`);
      if (!exists.ok) child = null;
    }
    if (!child?.key) {
      const res = await jira(route`/rest/api/3/issue`, {
        method: 'POST',
        body: recallItemPayload({ projectKey, subtaskTypeId: typeId, caseKey: state.caseKey, childRef: c.childRef, item }),
      });
      if (!res.ok) {
        lines.push(fail(`${c.childRef}: could not create "${item.summary(c.childRef)}" — ${errorText(res)}`));
        return { ok: false, lines };
      }
      child = { key: res.data.key, id: String(res.data.id) };
      state.children[item.kind] = child;
      await kvs.set(seedStateKey(c.childRef), state);
    }
    const d = drawings[item.trial];
    if (await findAttachment(child.key, d.filename)) {
      lines.push(info(`${c.childRef}: ${child.key} already has its ${item.trial}-recall drawing.`));
      continue;
    }
    const up = await uploadAttachment(child.key, d.filename, Buffer.from(d.pngBase64, 'base64'));
    if (up.ok) lines.push(ok(`${c.childRef}: ${child.key} — ${item.summary(c.childRef)}, drawing attached.`));
    else lines.push(warn(`${c.childRef}: ${child.key} created, but the drawing could not be attached (${up.error}).`));
  }
  return { ok: true, done: true, lines };
}
