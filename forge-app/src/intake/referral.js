// Referral → case automation.
//
//   trigger referral-created-trigger (avi:jira:created:issue, ignoreSelf) → referralHandler
//   referralHandler: recognise an "Evaluation referral", then createCaseFromReferral()
//
// createCaseFromReferral() is exported so workstream E's seed script can create cases through
// exactly the same code path (pass `referral: null` and explicit `fields` / `caseData`).

import { kvs } from '@forge/kvs';
import { setIssueProperty } from '../shared/jira.js';
import { CHILD_ITEMS, RECALL_ITEMS, LABELS, PROPS, KVS, PROJECT_KEY_DEFAULT } from '../shared/constants.js';
import { INTAKE_PROPS, INTAKE_KVS, LINK_TYPE_NAME, caseSummary } from './config.js';
import {
  adfToText,
  isEvaluationReferral,
  parseReferralText,
  syntheticRefFromId,
  buildCaseProperty,
  textToAdf,
} from './logic.js';
import { jira, asApp, addComment, route } from './jira-api.js';

const SYNTHETIC_NOTE = 'Synthetic data — demo record. No real child or family information.';

// ---------------------------------------------------------------------------------------------
// Issue types
// ---------------------------------------------------------------------------------------------

/** Find the case issue type (prefer "Task") and the sub-task type for a project. */
export async function findIssueTypes(projectKey, requester = asApp()) {
  const r = await jira(requester, route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes?maxResults=100`);
  if (!r.ok) throw new Error(`Cannot read issue types for project ${projectKey} (HTTP ${r.status}). Check the project key in Constellate Setup.`);
  const types = r.data?.issueTypes || r.data?.values || [];
  const lower = (s) => String(s || '').toLowerCase();
  const standard = types.filter((t) => !t.subtask);
  const caseType =
    standard.find((t) => lower(t.name) === 'task') ||
    standard.find((t) => !['epic', 'evaluation referral'].includes(lower(t.name)));
  const subtasks = types.filter((t) => t.subtask);
  const subtaskType = subtasks.find((t) => ['subtask', 'sub-task'].includes(lower(t.name))) || subtasks[0];
  if (!caseType) throw new Error(`Project ${projectKey} has no standard issue type for cases (expected "Task").`);
  if (!subtaskType) throw new Error(`Project ${projectKey} has no sub-task issue type; enable sub-tasks for this project.`);
  return { caseTypeId: caseType.id, caseTypeName: caseType.name, subtaskTypeId: subtaskType.id, subtaskTypeName: subtaskType.name };
}

async function getProjectKey(explicit) {
  if (explicit) return explicit;
  try {
    return (await kvs.get(KVS.projectKey)) || PROJECT_KEY_DEFAULT;
  } catch {
    return PROJECT_KEY_DEFAULT;
  }
}

async function createIssue(fields) {
  const r = await jira(asApp(), route`/rest/api/3/issue`, 'POST', { fields });
  if (!r.ok) throw new Error(`Create issue failed (HTTP ${r.status}): ${r.text.slice(0, 300)}`);
  return { key: r.data.key, id: r.data.id };
}

// ---------------------------------------------------------------------------------------------
// Case creation (shared with the seed script)
// ---------------------------------------------------------------------------------------------

/**
 * Create a Constellate case and its 4 child items.
 *
 * @param {object}  opts
 * @param {{key:string,id:string}|null} [opts.referral]  referral issue to link to (optional)
 * @param {string}  [opts.descriptionText]  plain text to parse for synthetic fields
 * @param {object}  [opts.fields]       explicit field values; override parsed ones
 *                                       ({childRef, ageYears, grade, referralReason, referralSource})
 * @param {object}  [opts.caseData]     extra/override keys for the constellate.case property
 *                                       (e.g. parentFormStatus, parentRatings for seeding)
 * @param {string}  [opts.projectKey]   default: KVS config:projectKey, else "CNST"
 * @param {string[]} [opts.extraLabels] extra labels for the case (e.g. "constellate-seed")
 * @returns {Promise<{caseKey, caseId, childRef, projectKey, children:{[kind]:{key,id}}, linked, warnings:string[]}>}
 */
export async function createCaseFromReferral(opts = {}) {
  const { referral = null, descriptionText = '', fields = {}, caseData = {}, extraLabels = [] } = opts;
  const warnings = [];
  const projectKey = await getProjectKey(opts.projectKey);
  const types = await findIssueTypes(projectKey);

  const parsed = { ...parseReferralText(descriptionText) };
  for (const [k, v] of Object.entries(fields)) if (v !== undefined && v !== null && v !== '') parsed[k] = v;
  const fallbackRef = referral?.id ? syntheticRefFromId(referral.id) : syntheticRefFromId(String(Date.now()));
  const caseProp = {
    ...buildCaseProperty(parsed, { fallbackRef }),
    ...(referral ? { referralKey: referral.key } : {}),
    ...caseData,
    schema: 1,
    synthetic: true,
  };
  const childRef = caseProp.childRef;

  // 1. Case issue
  const description = textToAdf(
    [
      SYNTHETIC_NOTE,
      `Child ref: ${childRef}`,
      `Age (years): ${caseProp.ageYears ?? 'not stated'}`,
      `Grade: ${caseProp.grade ?? 'not stated'}`,
      `Reason for referral: ${caseProp.referralReason}`,
      `Referral source: ${caseProp.referralSource}`,
      referral ? `Created automatically from referral ${referral.key}.` : 'Created by Constellate.',
    ].join('\n'),
  );
  const created = await createIssue({
    project: { key: projectKey },
    issuetype: { id: types.caseTypeId },
    summary: caseSummary(childRef),
    labels: [...new Set([LABELS.case, LABELS.synthetic, ...extraLabels])],
    description,
  });
  const caseKey = created.key;

  // 2. Case property (the source of truth for intake data)
  await setIssueProperty(caseKey, PROPS.case, caseProp);

  // 3. Child items (sequential: keeps ordering stable and stays well inside the 25 s budget)
  const children = {};
  for (const item of [...CHILD_ITEMS, ...RECALL_ITEMS]) {
    try {
      children[item.kind] = await createIssue({
        project: { key: projectKey },
        issuetype: { id: types.subtaskTypeId },
        parent: { key: caseKey },
        summary: item.summary(childRef),
        labels: [item.label, LABELS.synthetic],
      });
    } catch (err) {
      warnings.push(`Could not create "${item.summary(childRef)}": ${err.message}`);
    }
  }

  // 4. Link referral ↔ case
  let linked = false;
  if (referral?.key) {
    const r = await jira(asApp(), route`/rest/api/3/issueLink`, 'POST', {
      type: { name: LINK_TYPE_NAME },
      inwardIssue: { key: referral.key },
      outwardIssue: { key: caseKey },
    });
    linked = r.ok;
    if (!r.ok) warnings.push(`Could not link ${referral.key} to ${caseKey} (HTTP ${r.status}).`);
  }

  // 5. Comment on the case
  const childList = [...CHILD_ITEMS, ...RECALL_ITEMS].map((i) => `${children[i.kind]?.key || '(not created)'} — ${i.summary(childRef)}`);
  await addComment(
    caseKey,
    textToAdf(
      [
        `🧪 ${SYNTHETIC_NOTE}`,
        `Constellate created this evaluation case${referral ? ` from referral ${referral.key}` : ''} with ${Object.keys(children).length} child items:`,
        ...childList,
        ...(warnings.length ? ['Warnings:', ...warnings] : []),
        'Ask the Intake Coordinator agent "What is missing for this case?" to see the intake checklist.',
      ].join('\n'),
    ),
  );

  return { caseKey, caseId: created.id, childRef, projectKey, children, linked, warnings };
}

// ---------------------------------------------------------------------------------------------
// Trigger handler
// ---------------------------------------------------------------------------------------------

/** Look up a JSM request type name for an issue; null if not a JSM request or not readable. */
async function getRequestTypeName(issueKey) {
  const r = await jira(asApp(), route`/rest/servicedeskapi/request/${issueKey}?expand=requestType`);
  if (!r.ok) return null;
  if (r.data?.requestType?.name) return r.data.requestType.name;
  // Fallback when the expand is not honoured: look the request type up by id.
  if (r.data?.serviceDeskId && r.data?.requestTypeId) {
    const t = await jira(asApp(), route`/rest/servicedeskapi/servicedesk/${r.data.serviceDeskId}/requesttype/${r.data.requestTypeId}`);
    if (t.ok) return t.data?.name || null;
  }
  return null;
}

/** Try to take a one-hour lock for this referral; false when another delivery holds it. */
async function acquireLock(issueId) {
  try {
    await kvs.set(INTAKE_KVS.referralLock(issueId), { at: new Date().toISOString() }, {
      keyPolicy: 'FAIL_IF_EXISTS',
      ttl: { value: 1, unit: 'HOURS' },
    });
    return true;
  } catch (err) {
    const status = err?.responseDetails?.status;
    if (status === 409 || /exist|conflict/i.test(`${err?.code} ${err?.message}`)) return false;
    // Storage trouble should not block intake; the issue-property marker still guards replays.
    console.warn('[intake] referral lock unavailable, continuing:', err?.message);
    return true;
  }
}

/**
 * Product-event handler for avi:jira:created:issue.
 * Returns a small status object (useful in logs and tests); never throws.
 */
export async function referralHandler(event) {
  const issueRef = event?.issue;
  if (!issueRef?.id) return { skipped: 'no issue in event' };
  if (event.selfGenerated) return { skipped: 'created by this app' };

  try {
    const r = await jira(
      asApp(),
      route`/rest/api/3/issue/${issueRef.id}?fields=summary,description,labels,issuetype,project&properties=${INTAKE_PROPS.referral},${PROPS.case}`,
    );
    if (!r.ok) return { skipped: `cannot read issue (HTTP ${r.status})` };
    const issue = r.data;
    const props = issue.properties || {};
    if (props[PROPS.case]) return { skipped: 'issue is a case' };
    if (props[INTAKE_PROPS.referral]?.status === 'done' || props[INTAKE_PROPS.referral]?.status === 'processing') {
      return { skipped: `already ${props[INTAKE_PROPS.referral].status}`, caseKey: props[INTAKE_PROPS.referral].caseKey };
    }

    const f = issue.fields || {};
    const isServiceDesk = f.project?.projectTypeKey === 'service_desk';
    const requestTypeName = isServiceDesk ? await getRequestTypeName(issue.key) : null;
    const verdict = isEvaluationReferral({ issueTypeName: f.issuetype?.name, labels: f.labels || [], requestTypeName });
    if (!verdict.match) return { skipped: verdict.reason };

    if (!(await acquireLock(issue.id))) return { skipped: 'another delivery is processing this referral' };
    const startedAt = new Date().toISOString();
    await setIssueProperty(issue.key, INTAKE_PROPS.referral, { schema: 1, status: 'processing', startedAt });

    try {
      const result = await createCaseFromReferral({
        referral: { key: issue.key, id: issue.id },
        descriptionText: `${adfToText(f.description)}\n${f.summary || ''}`,
        fields: { referralSource: requestTypeName ? 'JSM portal — Evaluation referral' : 'Jira — Evaluation referral' },
      });
      await setIssueProperty(issue.key, INTAKE_PROPS.referral, {
        schema: 1,
        status: 'done',
        caseKey: result.caseKey,
        childRef: result.childRef,
        matchedBy: verdict.reason,
        startedAt,
        finishedAt: new Date().toISOString(),
      });
      await addComment(
        issue.key,
        textToAdf(
          [
            `🧪 ${SYNTHETIC_NOTE}`,
            `Thanks — this evaluation referral has been received. Constellate created case ${result.caseKey} for ${result.childRef} with its parent form, teacher form, complex figure and report items.`,
            ...(result.warnings.length ? ['Some steps need attention:', ...result.warnings] : []),
          ].join('\n'),
        ),
      );
      return { created: result.caseKey, childRef: result.childRef, warnings: result.warnings };
    } catch (err) {
      console.error('[intake] case creation failed', err);
      await setIssueProperty(issue.key, INTAKE_PROPS.referral, {
        schema: 1,
        status: 'error',
        error: String(err.message || err).slice(0, 500),
        startedAt,
        finishedAt: new Date().toISOString(),
      }).catch(() => {});
      await kvs.delete(INTAKE_KVS.referralLock(issue.id)).catch(() => {});
      await addComment(
        issue.key,
        textToAdf(
          `Constellate could not create the evaluation case for this referral: ${err.message}\nAn admin can check Constellate Setup (project key, sub-task issue type) and then re-create the referral.`,
        ),
      ).catch(() => {});
      return { error: err.message };
    }
  } catch (err) {
    console.error('[intake] referral handler failed', err);
    return { error: err.message };
  }
}
