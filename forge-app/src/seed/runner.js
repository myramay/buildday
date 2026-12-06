// Seeding runner — performs one step of the synthetic demo data load against Jira + KVS.
//
// Each step handles one case and one phase ("create" or "finish"); the Setup page calls the steps in
// order (see plan.js buildSeedSteps). Progress is saved to KVS (seed:case:{childRef}) after every
// sub-step, so a step can be re-run safely and a step that runs low on time returns { again: true }
// and is simply called again (Forge functions have a 25 s limit).
//
// Writes use asUser() — the Jira admin running setup — except custom-field values, which only the
// owning app may set (asApp, PUT /rest/api/3/app/field/{fieldId}/value).

import { kvs, WhereConditions } from '@forge/kvs';
import { route } from '@forge/api';
import seedData from './generated/seed-data.js';
import {
  buildSeedSteps,
  buildCasePlan,
  buildIssuePayload,
  buildDraftProperty,
  buildReviewRecord,
  buildDraftCommentAdf,
  buildReviewCommentAdf,
  seedTimeline,
  annotatedFilename,
  syntheticJql,
  seedStateKey,
  SEED_STATE_PREFIX,
  validateSeedData,
} from './plan.js';
import { uploadAttachment, findAttachment } from './attachments.js';
import { LABELS, PROPS, KVS, STATUS } from '../shared/constants.js';
import { transitionToFirst, setIssueProperty } from '../shared/jira.js';
import { jira, errorText, ok, warn, fail, info } from '../setup/http.js';
import { getProjectKey, getSetup, updateSetup } from '../setup/config.js';
import { getIssueTypes } from '../setup/project.js';

const TIME_BUDGET_MS = 17000; // leave headroom under the 25 s function limit
const FIELD_NAMES = { draftScore: 'Constellate Draft Score', confidence: 'Constellate Agent Confidence' };

export function seedSummary() {
  const steps = buildSeedSteps(seedData);
  return {
    steps,
    engine: seedData.engine,
    drawingSource: seedData.drawingSource,
    generatedAt: seedData.generatedAt,
    cases: seedData.cases.map((c) => ({ childRef: c.childRef, stage: c.stage })),
    problems: validateSeedData(seedData),
  };
}

async function loadState(childRef) {
  return (await kvs.get(seedStateKey(childRef))) || { childRef, children: {}, done: {} };
}
const saveState = (state) => kvs.set(seedStateKey(state.childRef), state);

async function issueExists(key) {
  if (!key) return false;
  const res = await jira(route`/rest/api/3/issue/${key}?fields=summary`);
  return res.ok;
}

async function createIssue(body) {
  const res = await jira(route`/rest/api/3/issue`, { method: 'POST', body });
  if (!res.ok) return { ok: false, error: errorText(res) };
  return { ok: true, id: String(res.data.id), key: res.data.key };
}

async function addComment(issueKey, adf) {
  const res = await jira(route`/rest/api/3/issue/${issueKey}/comment`, { method: 'POST', body: { body: adf } });
  return res.ok ? { ok: true } : { ok: false, error: errorText(res) };
}

async function addLabel(issueKey, label) {
  const res = await jira(route`/rest/api/3/issue/${issueKey}`, { method: 'PUT', body: { update: { labels: [{ add: label }] } } });
  return res.ok;
}

async function issueTypesFor(projectKey) {
  const setup = await getSetup();
  const t = setup.project?.key === projectKey ? setup.project.issueTypes : null;
  if (t?.taskId && t?.subtaskId) return t;
  const fresh = await getIssueTypes(projectKey);
  return fresh.ok ? fresh : null;
}

async function findAppFields() {
  const res = await jira(route`/rest/api/3/field`);
  if (!res.ok) return {};
  const byName = (n) => (res.data || []).find((f) => f.name === n)?.id || null;
  return { draftScore: byName(FIELD_NAMES.draftScore), confidence: byName(FIELD_NAMES.confidence) };
}

async function setAppField(fieldId, issueId, value) {
  const res = await jira(
    route`/rest/api/3/app/field/${fieldId}/value`,
    { method: 'PUT', body: { updates: [{ issueIds: [Number(issueId)], value }] } },
    'app'
  );
  return res.ok ? null : errorText(res);
}

// ---------------------------------------------------------------------------------------------
// Phase "create": case issue (+ constellate.case property) and the four child items.
// ---------------------------------------------------------------------------------------------
async function createPhase({ plan, state, projectKey, types, lines }) {
  if (state.caseKey && !(await issueExists(state.caseKey))) {
    lines.push(info(`${plan.childRef}: previously seeded case ${state.caseKey} is gone; recreating.`));
    state.caseKey = null;
    state.caseId = null;
    state.children = {};
    state.done = {};
  }
  if (!state.caseKey) {
    const r = await createIssue(
      buildIssuePayload({
        projectKey,
        issueTypeId: types.taskId,
        summary: plan.summary,
        labels: plan.labels,
        description: plan.description,
        properties: { [PROPS.case]: plan.caseProperty },
      })
    );
    if (!r.ok) {
      lines.push(fail(`${plan.childRef}: could not create the case — ${r.error}`));
      return false;
    }
    Object.assign(state, { caseKey: r.key, caseId: r.id });
    await saveState(state);
    lines.push(ok(`${plan.childRef}: created case ${r.key}.`));
  } else {
    lines.push(info(`${plan.childRef}: case ${state.caseKey} already exists.`));
  }
  for (const child of plan.children) {
    if (state.children[child.kind]?.key) continue;
    const r = await createIssue(
      buildIssuePayload({
        projectKey,
        issueTypeId: types.subtaskId,
        summary: child.summary,
        labels: child.labels,
        description: child.description,
        parentKey: state.caseKey,
      })
    );
    if (!r.ok) {
      lines.push(fail(`${plan.childRef}: could not create "${child.summary}" — ${r.error}`));
      return false;
    }
    state.children[child.kind] = { key: r.key, id: r.id };
    await saveState(state);
  }
  lines.push(ok(`${plan.childRef}: child items ${plan.children.map((c) => state.children[c.kind].key).join(', ')}.`));
  return true;
}

// ---------------------------------------------------------------------------------------------
// Phase "finish": statuses, drawing + annotated image, draft property, review record.
// ---------------------------------------------------------------------------------------------
async function finishPhase({ plan, state, caseIndex, accountId, lines, outOfTime }) {
  const d = state.done;
  const step = async (name, fn) => {
    if (d[name]) return true;
    if (outOfTime()) return false;
    const res = await fn();
    if (res === false) return false; // a real failure: stop here (already reported in `lines`)
    d[name] = true;
    await saveState(state);
    return true;
  };
  const tryTransition = async (key, targets) => {
    const r = await transitionToFirst(key, targets, 'user');
    if (!r.ok) lines.push(warn(`${key}: no transition to ${targets.join(' / ')} (available: ${(r.available || []).join(', ') || 'none'}).`));
    return r;
  };

  if (!state.timeline) {
    state.timeline = seedTimeline(caseIndex);
    await saveState(state);
  }

  if (plan.caseStatus && !(await step('caseStatus', () => tryTransition(state.caseKey, plan.caseStatus)))) return false;
  for (const child of plan.children) {
    if (child.kind === 'scoreCfig' || !child.targetStatus) continue;
    const key = state.children[child.kind].key;
    if (!(await step(`status:${child.kind}`, () => tryTransition(key, child.targetStatus)))) return false;
  }

  const score = state.children.scoreCfig;
  if (!plan.drawing) {
    lines.push(ok(`${plan.childRef}: ${plan.stageTitle}.`));
    return true;
  }

  // Drawing on the "Score: Complex Figure" item; leave it unassigned for the judge to assign.
  const okDrawing = await step('drawing', async () => {
    const existing = await findAttachment(score.key, plan.drawing.filename);
    if (existing) {
      state.drawingAttachmentId = existing;
      return true;
    }
    const up = await uploadAttachment(score.key, plan.drawing.filename, Buffer.from(plan.drawing.pngBase64, 'base64'));
    if (!up.ok) {
      lines.push(fail(`${score.key}: drawing upload failed — ${up.error}`));
      return false;
    }
    state.drawingAttachmentId = up.id;
    lines.push(ok(`${score.key}: attached ${plan.drawing.filename} (${up.method}).`));
    return true;
  });
  if (!okDrawing) return false;
  if (!state.drawingAttachmentId) return false;
  if (!(await step('unassigned', async () => {
    await jira(route`/rest/api/3/issue/${score.key}/assignee`, { method: 'PUT', body: { accountId: null } });
    return true;
  }))) return false;

  if (!plan.draft) {
    lines.push(ok(`${plan.childRef}: ${score.key} is ready to assign to the Constellate Scoring Agent.`));
    return true;
  }

  // Annotated image + constellate.draftScore (source "seed").
  const annName = annotatedFilename(plan.draft.runId);
  if (!(await step('annotated', async () => {
    if (!plan.draft.annotatedPngBase64) return true;
    const existing = await findAttachment(score.key, annName);
    if (existing) {
      state.annotatedAttachmentId = existing;
      return true;
    }
    const up = await uploadAttachment(score.key, annName, Buffer.from(plan.draft.annotatedPngBase64, 'base64'));
    if (!up.ok) {
      lines.push(warn(`${score.key}: annotated image upload failed — ${up.error}`));
      return true; // the panel still works from the property; do not block
    }
    state.annotatedAttachmentId = up.id;
    return true;
  }))) return false;

  if (!(await step('draft', async () => {
    const warnings = [];
    const fields = await findAppFields();
    const total = plan.draft.score.total_score;
    const conf = plan.draft.score.overall_confidence;
    if (fields.draftScore) {
      const e = await setAppField(fields.draftScore, score.id, total);
      if (e) warnings.push(`Could not set ${FIELD_NAMES.draftScore}: ${e}`);
    } else warnings.push(`Custom field not found: ${FIELD_NAMES.draftScore}`);
    if (fields.confidence) {
      const e = await setAppField(fields.confidence, score.id, conf);
      if (e) warnings.push(`Could not set ${FIELD_NAMES.confidence}: ${e}`);
    } else warnings.push(`Custom field not found: ${FIELD_NAMES.confidence}`);
    const prop = buildDraftProperty({
      draft: plan.draft,
      timeline: state.timeline,
      sourceAttachmentId: state.drawingAttachmentId,
      annotatedAttachmentId: state.annotatedAttachmentId,
      warnings,
    });
    try {
      await setIssueProperty(score.key, PROPS.draftScore, prop, 'user');
    } catch (e) {
      lines.push(fail(`${score.key}: could not store the draft score — ${e.message}`));
      return false;
    }
    state.draftProperty = { runId: prop.runId }; // keep KVS state small
    lines.push(ok(`${score.key}: stored seed draft ${plan.draft.score.total_score}/36 (${PROPS.draftScore}).`));
    return true;
  }))) return false;

  if (!(await step('draftComment', async () => {
    const prop = buildDraftProperty({ draft: plan.draft, timeline: state.timeline, sourceAttachmentId: state.drawingAttachmentId, annotatedAttachmentId: state.annotatedAttachmentId });
    const r = await addComment(score.key, buildDraftCommentAdf(prop, { annotatedName: state.annotatedAttachmentId ? annName : null }));
    if (!r.ok) lines.push(warn(`${score.key}: draft comment failed — ${r.error}`));
    await addLabel(score.key, LABELS.drafted);
    return true;
  }))) return false;

  if (!plan.review) {
    if (!(await step('needsReview', async () => {
      const r = await tryTransition(score.key, STATUS.needsReview);
      if (!r.ok) await addLabel(score.key, LABELS.needsReview);
      return true;
    }))) return false;
    lines.push(ok(`${plan.childRef}: ${score.key} is waiting for clinician review.`));
    return true;
  }

  // Completed: synthetic clinician review record (ground truth = final scores) + Scored.
  if (!(await step('review', async () => {
    const existing = await kvs.get(KVS.review(score.id));
    if (existing && existing.source !== 'seed') {
      lines.push(info(`${score.key}: a real review record already exists; not overwriting it.`));
      return true;
    }
    const prop = buildDraftProperty({ draft: plan.draft, timeline: state.timeline, sourceAttachmentId: state.drawingAttachmentId, annotatedAttachmentId: state.annotatedAttachmentId });
    const record = buildReviewRecord({
      issueId: score.id,
      issueKey: score.key,
      caseKey: state.caseKey,
      draftProperty: prop,
      groundTruth: plan.drawing.groundTruth,
      reviewerAccountId: accountId,
      timeline: state.timeline,
    });
    await kvs.set(KVS.review(score.id), record);
    const c = await addComment(score.key, buildReviewCommentAdf(record));
    if (!c.ok) lines.push(warn(`${score.key}: review comment failed — ${c.error}`));
    lines.push(ok(`${score.key}: seed review saved (${record.decision}, final ${record.finalTotal}/36).`));
    return true;
  }))) return false;

  if (!(await step('scored', async () => {
    let r = await transitionToFirst(score.key, STATUS.scored, 'user');
    if (!r.ok) {
      await transitionToFirst(score.key, STATUS.needsReview, 'user');
      r = await tryTransition(score.key, STATUS.scored);
    }
    return true;
  }))) return false;
  lines.push(ok(`${plan.childRef}: ${score.key} complete.`));
  return true;
}

/** Run one seed step. Returns { ok, again, lines, step }. */
export async function runSeedStep({ index, accountId }) {
  const t0 = Date.now();
  const outOfTime = () => Date.now() - t0 > TIME_BUDGET_MS;
  const lines = [];
  const steps = buildSeedSteps(seedData);
  const s = steps[index];
  if (!s) return { ok: false, lines: [fail(`No seed step ${index}.`)] };

  const projectKey = await getProjectKey();
  const types = await issueTypesFor(projectKey);
  if (!types?.taskId || !types?.subtaskId) {
    return { ok: false, step: s, lines: [fail(`Project ${projectKey} is not ready (work types missing). Run "Create / verify project" first.`)] };
  }

  const c = seedData.cases[s.caseIndex];
  const plan = buildCasePlan(c, seedData);
  const state = await loadState(c.childRef);

  if (s.phase === 'create' || !state.caseKey || Object.keys(state.children || {}).length < plan.children.length) {
    const created = await createPhase({ plan, state, projectKey, types, lines });
    if (!created) return { ok: false, step: s, lines };
    if (s.phase === 'create') return { ok: true, step: s, lines };
  }
  if (state.finished) {
    lines.push(info(`${c.childRef}: already loaded (${state.caseKey}).`));
    return { ok: true, step: s, lines };
  }
  const done = await finishPhase({ plan, state, caseIndex: s.caseIndex, accountId, lines, outOfTime });
  if (done) {
    state.finished = true;
    await saveState(state);
    if (s.index === steps.length - 1) {
      await updateSetup({ seed: { loadedAt: new Date().toISOString(), engine: seedData.engine, cases: steps.length / 2 } }, { step: 'seed', warnings: [] });
    }
    return { ok: true, step: s, lines };
  }
  if (outOfTime()) {
    lines.push(info(`${c.childRef}: continuing (time budget reached)…`));
    return { ok: true, again: true, step: s, lines };
  }
  return { ok: false, step: s, lines };
}

/** Seeded cases currently recorded in KVS, for the status panel. */
export async function seedStates() {
  const out = [];
  let cursor;
  do {
    let q = kvs.query().where('key', WhereConditions.beginsWith(SEED_STATE_PREFIX)).limit(50);
    if (cursor) q = q.cursor(cursor);
    const page = await q.getMany();
    for (const r of page.results) {
      const v = r.value || {};
      out.push({ childRef: v.childRef, caseKey: v.caseKey, scoreKey: v.children?.scoreCfig?.key || null, finished: !!v.finished });
    }
    cursor = page.nextCursor;
  } while (cursor);
  return out.sort((a, b) => String(a.childRef).localeCompare(String(b.childRef)));
}

// ---------------------------------------------------------------------------------------------
// Removal: delete issues labelled "synthetic" in the project, then seed review records + state.
// ---------------------------------------------------------------------------------------------
async function deleteKvsWhere(prefix, predicate) {
  let cursor;
  let n = 0;
  const keys = [];
  do {
    let q = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(100);
    if (cursor) q = q.cursor(cursor);
    const page = await q.getMany();
    for (const r of page.results) if (predicate(r.value)) keys.push(r.key);
    cursor = page.nextCursor;
  } while (cursor);
  for (const k of keys) {
    await kvs.delete(k);
    n++;
  }
  return n;
}

export async function runRemoveStep() {
  const t0 = Date.now();
  const lines = [];
  const projectKey = await getProjectKey();
  const jql = syntheticJql(projectKey);
  const res = await jira(route`/rest/api/3/search/jql?jql=${jql}&maxResults=25&fields=parent,summary`);
  if (!res.ok && res.status !== 400) {
    return { ok: false, done: false, lines: [fail(`Search failed: ${errorText(res)}`)] };
  }
  const issues = res.ok ? res.data?.issues || [] : [];
  const listed = new Set(issues.map((i) => String(i.id)));
  let deleted = 0;
  let gone = 0;
  let failed = 0;
  let attempted = 0;
  for (const issue of issues) {
    if (Date.now() - t0 > TIME_BUDGET_MS) break;
    const parentId = issue.fields?.parent?.id ? String(issue.fields.parent.id) : null;
    if (parentId && listed.has(parentId)) continue; // removed together with its parent
    attempted++;
    const del = await jira(route`/rest/api/3/issue/${issue.id}?deleteSubtasks=true`, { method: 'DELETE' });
    if (del.ok) deleted++;
    else if (del.status === 404) gone++; // search index lags behind deletes
    else {
      failed++;
      lines.push(warn(`${issue.key}: delete failed — ${errorText(del)}`));
    }
    await kvs.delete(KVS.review(String(issue.id)));
  }
  if (deleted) lines.push(ok(`Deleted ${deleted} synthetic work item(s) (with their sub-tasks).`));
  if (failed) return { ok: false, done: false, lines };

  // Done when the search is empty, or only returns items that are already gone (index lag).
  const finished = issues.length === 0 || (attempted > 0 && gone === attempted);
  if (!finished) return { ok: true, done: false, lines };

  // Final cleanup: review records for seeded score items + all seed review records + seed state.
  let cursor;
  const scoreIds = [];
  do {
    let q = kvs.query().where('key', WhereConditions.beginsWith(SEED_STATE_PREFIX)).limit(100);
    if (cursor) q = q.cursor(cursor);
    const page = await q.getMany();
    for (const r of page.results) if (r.value?.children?.scoreCfig?.id) scoreIds.push(r.value.children.scoreCfig.id);
    cursor = page.nextCursor;
  } while (cursor);
  for (const id of scoreIds) await kvs.delete(KVS.review(String(id)));
  const seedReviews = await deleteKvsWhere(KVS.reviewPrefix, (v) => v?.source === 'seed');
  const states = await deleteKvsWhere(SEED_STATE_PREFIX, () => true);
  await updateSetup({ seed: null }, { step: 'seed', warnings: [] });
  lines.push(ok(`Removed ${scoreIds.length + seedReviews} review record(s) and ${states} seed progress record(s). Demo data cleared from ${projectKey}.`));
  return { ok: true, done: true, lines };
}
