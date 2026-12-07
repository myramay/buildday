// Loads everything the intake actions and the brief need about one case, in one place.
// Output shape is documented at the top of logic.js ("case context").

import { kvs } from '@forge/kvs';
import { LABELS, CHILD_ITEMS, PROPS, KVS, PROJECT_KEY_DEFAULT } from '../shared/constants.js';
import { INTAKE_PROPS } from './config.js';
import { classifyChildren, isChildRef, caseByRefJql, listCasesJql, pickCaseByRef } from './logic.js';
import { jira, route } from './jira-api.js';

const CHILD_LABELS = CHILD_ITEMS.map((c) => c.label);

/** Error with a message that is safe to show to the user via the agent. */
export class CaseLookupError extends Error {}

/** Configured Constellate project key (KVS config:projectKey, default CNST). */
export async function getProjectKey() {
  try {
    return (await kvs.get(KVS.projectKey)) || PROJECT_KEY_DEFAULT;
  } catch {
    return PROJECT_KEY_DEFAULT;
  }
}

/** Find the case issue key for a pseudonymous child ref such as SYN-0002. */
export async function resolveChildRef(requester, rawRef) {
  const ref = String(rawRef || '').trim().toUpperCase();
  const projectKey = await getProjectKey();
  const jql = caseByRefJql(projectKey, ref);
  const r = await jira(requester, route`/rest/api/3/search/jql?jql=${jql}&maxResults=10&fields=summary&properties=${PROPS.case}`);
  if (!r.ok) throw new Error(`Searching ${projectKey} for ${ref} failed (HTTP ${r.status}).`);
  const key = pickCaseByRef(r.data?.issues || [], ref, PROPS.case);
  if (!key) {
    throw new CaseLookupError(`No Constellate case for ${ref} was found in project ${projectKey}, or you do not have permission to view it.`);
  }
  return key;
}

/**
 * Resolve whatever the user gave (child ref, case, child item, or referral) to the case issue key.
 * - a pseudonymous child ref (SYN-0002) → the case whose constellate.case childRef matches
 * - a case (label constellate-case, or has the constellate.case property) → itself
 * - a child item (sub-task with a constellate child label) → its parent
 * - a referral (has the constellate.referral marker) → the case it created
 */
export async function resolveCaseKey(requester, rawKey) {
  if (isChildRef(rawKey)) return resolveChildRef(requester, rawKey);
  const key = String(rawKey || '').trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9_]+-\d+$/.test(key)) {
    throw new CaseLookupError(`"${rawKey || ''}" is not a case reference. Give a child ref such as SYN-0002, a case key such as CNST-10, or open the case and ask again.`);
  }
  const r = await jira(
    requester,
    route`/rest/api/3/issue/${key}?fields=labels,parent,issuetype&properties=${PROPS.case},${INTAKE_PROPS.referral}`,
  );
  if (r.status === 404) throw new CaseLookupError(`Work item ${key} was not found, or you do not have permission to view it.`);
  if (!r.ok) throw new Error(`Reading ${key} failed (HTTP ${r.status}).`);
  const labels = r.data.fields?.labels || [];
  const props = r.data.properties || {};
  if (labels.includes(LABELS.case) || props[PROPS.case]) return r.data.key;
  if (r.data.fields?.parent && labels.some((l) => CHILD_LABELS.includes(l))) return r.data.fields.parent.key;
  if (props[INTAKE_PROPS.referral]?.caseKey) return props[INTAKE_PROPS.referral].caseKey;
  if (r.data.fields?.parent) {
    // A sub-task without our labels: accept the parent only if the parent is a case.
    return resolveCaseKey(requester, r.data.fields.parent.key);
  }
  throw new CaseLookupError(`${key} is not a Constellate case (no "${LABELS.case}" label). Give the case key, or a child item of the case.`);
}

/** Build the full case context for `caseKey` (already resolved). */
export async function loadCaseContext(requester, caseKey) {
  const r = await jira(
    requester,
    route`/rest/api/3/issue/${caseKey}?fields=summary,status,labels,subtasks&properties=${PROPS.case},${INTAKE_PROPS.brief}`,
  );
  if (r.status === 404) throw new CaseLookupError(`Case ${caseKey} was not found, or you do not have permission to view it.`);
  if (!r.ok) throw new Error(`Reading case ${caseKey} failed (HTTP ${r.status}).`);
  const issue = r.data;
  const props = issue.properties || {};

  // fields.subtasks has no labels, so read each sub-task (a case has 4; this is cheap and,
  // unlike JQL search, not subject to search-index lag right after creation).
  const subtaskKeys = (issue.fields?.subtasks || []).map((s) => s.key);
  const subtasks = (
    await Promise.all(
      subtaskKeys.map((k) =>
        jira(requester, route`/rest/api/3/issue/${k}?fields=summary,status,labels,attachment&properties=${PROPS.draftScore}`),
      ),
    )
  )
    .filter((x) => x.ok)
    .map((x) => x.data);
  const children = classifyChildren(subtasks);

  const scoreRaw = subtasks.find((s) => s.key === children.scoreCfig?.key);
  const draft = scoreRaw?.properties?.[PROPS.draftScore] || null;
  let review = null;
  if (children.scoreCfig?.id) {
    try {
      review = (await kvs.get(KVS.review(children.scoreCfig.id))) || null;
    } catch (err) {
      console.warn('[intake] could not read review record', err?.message);
    }
  }

  const caseData = props[PROPS.case] || null;
  return {
    caseKey: issue.key,
    caseId: issue.id,
    caseSummary: issue.fields?.summary || '',
    caseStatus: issue.fields?.status?.name || null,
    caseData,
    referralKey: caseData?.referralKey || null,
    children,
    draft,
    review,
    brief: props[INTAKE_PROPS.brief] || null,
  };
}

/**
 * Keys of every Constellate case in the configured project (JQL search; may lag a few seconds
 * behind issue creation). Returns { projectKey, keys, truncated }.
 */
export async function listCaseKeys(requester, { max = 50 } = {}) {
  const projectKey = await getProjectKey();
  const jql = listCasesJql(projectKey);
  const keys = [];
  let nextPageToken;
  for (let page = 0; page < 5 && keys.length < max; page++) {
    const r = nextPageToken
      ? await jira(requester, route`/rest/api/3/search/jql?jql=${jql}&maxResults=50&fields=summary&nextPageToken=${nextPageToken}`)
      : await jira(requester, route`/rest/api/3/search/jql?jql=${jql}&maxResults=50&fields=summary`);
    if (!r.ok) throw new Error(`Searching ${projectKey} for cases failed (HTTP ${r.status}).`);
    for (const i of r.data?.issues || []) keys.push(i.key);
    nextPageToken = r.data?.nextPageToken;
    if (!nextPageToken) break;
  }
  return { projectKey, keys: keys.slice(0, max), truncated: keys.length > max || !!nextPageToken };
}
