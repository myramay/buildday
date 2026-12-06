// Step 2 — "Create workflow statuses".
//
// Ensures "Needs Clinician Review" and "Scored" exist in the project's workflow(s) for the case and
// sub-task work types and that every status can transition to them (GLOBAL transitions).
//
// REST (Jira Cloud v3, verified against the OpenAPI spec; all need manage:jira-configuration):
//   POST /rest/api/3/workflows                      Bulk get workflows (by projectAndIssueTypes)
//   GET  /rest/api/3/workflow/{id}/projectUsages    which projects share a workflow
//   GET  /rest/api/3/statuses/search                find an existing global status by name
//   POST /rest/api/3/statuses                       Bulk create statuses (GLOBAL scope, company-managed)
//   POST /rest/api/3/workflows/update/validation    dry run
//   POST /rest/api/3/workflows/update               apply
//   GET  /rest/api/3/project/{key}/statuses         verify
//
// Safety: we only edit a workflow that is project-scoped (team-managed) or used by this project
// alone. Shared workflows get the manual checklist instead. Nothing is ever removed. The app tolerates
// missing statuses (STATUS fallback lists), so this step never blocks anything.

import { route } from '@forge/api';
import { randomUUID } from 'node:crypto';
import { jira, errorText, ok, warn, fail, info } from './http.js';
import { getSetup, updateSetup, getProjectKey } from './config.js';
import { getProject, getIssueTypes } from './project.js';
import { REQUIRED_STATUSES, analyzeWorkflow, buildWorkflowUpdate, statusChecklist } from './workflow-patch.js';

const lower = (s) => String(s || '').toLowerCase();

/** Status names per work type, from GET /project/{key}/statuses. */
export async function projectStatusNames(projectKey) {
  const res = await jira(route`/rest/api/3/project/${projectKey}/statuses`);
  if (!res.ok) return { ok: false, error: errorText(res) };
  const byType = {};
  for (const t of res.data || []) byType[t.id] = (t.statuses || []).map((s) => s.name);
  return { ok: true, byType };
}

async function workflowUsedOnlyBy(workflowId, projectId) {
  const res = await jira(route`/rest/api/3/workflow/${workflowId}/projectUsages?maxResults=50`);
  if (!res.ok) return null; // unknown
  const ids = (res.data?.projects?.values || []).map((p) => String(p.id));
  return ids.length > 0 && ids.every((id) => id === String(projectId)) && !res.data?.projects?.nextPageToken;
}

async function findGlobalStatus(name) {
  const res = await jira(route`/rest/api/3/statuses/search?searchString=${name}&maxResults=50`);
  if (!res.ok) return null;
  return (res.data?.values || []).find((s) => lower(s.name) === lower(name) && s.scope?.type === 'GLOBAL') || null;
}

async function createGlobalStatus(req) {
  const res = await jira(route`/rest/api/3/statuses`, {
    method: 'POST',
    body: { scope: { type: 'GLOBAL' }, statuses: [{ name: req.name, statusCategory: req.statusCategory, description: req.description }] },
  });
  if (!res.ok) return { ok: false, error: errorText(res) };
  const s = (res.data || [])[0];
  return s ? { ok: true, status: s } : { ok: false, error: 'empty response' };
}

/** Patch one workflow. Returns { changed, lines, warnings }. */
async function patchWorkflow({ readResponse, workflow, project, createdBySetup }) {
  const lines = [];
  const warnings = [];
  const label = `workflow "${workflow.name}"`;
  const { missing, unreachable } = analyzeWorkflow(readResponse, workflow);
  if (!missing.length && !unreachable.length) {
    lines.push(ok(`${label} already has ${REQUIRED_STATUSES.map((r) => r.name).join(' and ')} with transitions.`));
    return { changed: false, lines, warnings };
  }
  if (workflow.isEditable === false) {
    warnings.push(`${label} is not editable by the API.`);
    return { changed: false, lines, warnings };
  }

  const teamManaged = workflow.scope?.type === 'PROJECT';
  if (!teamManaged) {
    const only = await workflowUsedOnlyBy(workflow.id, project.id);
    if (only === false || (only === null && !createdBySetup)) {
      warnings.push(`${label} is shared with other projects; not changing it automatically.`);
      return { changed: false, lines, warnings };
    }
  }

  // Prepare the new statuses.
  const additions = [];
  for (const req of missing) {
    if (teamManaged) {
      additions.push({ ...req, statusReference: randomUUID() });
      continue;
    }
    let s = await findGlobalStatus(req.name);
    if (!s) {
      const created = await createGlobalStatus(req);
      if (!created.ok) {
        warnings.push(`Could not create status "${req.name}": ${created.error}`);
        continue;
      }
      s = created.status;
      lines.push(ok(`Created status "${s.name}" (id ${s.id}).`));
    } else {
      lines.push(info(`Reusing existing status "${s.name}" (id ${s.id}).`));
    }
    additions.push({ id: String(s.id), name: s.name, statusCategory: s.statusCategory || req.statusCategory, description: s.description || req.description, statusReference: String(s.id) });
  }
  const reachTargets = unreachable.map((u) => ({ name: u.required.name, statusReference: u.statusReference }));
  if (!additions.length && !reachTargets.length) return { changed: false, lines, warnings };

  const payload = buildWorkflowUpdate({ readResponse, workflow, additions, reachTargets });

  // Dry run first: report precise validation errors instead of a half-applied change.
  const v = await jira(route`/rest/api/3/workflows/update/validation`, {
    method: 'POST',
    body: { payload, validationOptions: { levels: ['ERROR'] } },
  });
  if (v.ok && (v.data?.errors || []).length) {
    warnings.push(`${label} validation failed: ${(v.data.errors || []).map((e) => e.message || e.code).join('; ')}`);
    return { changed: false, lines, warnings };
  }
  if (!v.ok && v.status !== 404) lines.push(info(`Validation endpoint returned ${errorText(v)}; trying the update anyway.`));

  const u = await jira(route`/rest/api/3/workflows/update`, { method: 'POST', body: payload });
  if (!u.ok) {
    warnings.push(`${label} update failed: ${errorText(u)}`);
    return { changed: false, lines, warnings };
  }
  const names = [...additions.map((a) => a.name), ...reachTargets.map((r) => r.name)];
  lines.push(ok(`Updated ${label}: added ${names.join(', ')} with "any status → here" transitions.`));
  if (u.data?.taskId) lines.push(info(`Jira is applying the change in the background (task ${u.data.taskId}).`));
  return { changed: true, lines, warnings };
}

export async function ensureStatuses() {
  const lines = [];
  const warnings = [];
  const projectKey = await getProjectKey();
  const setup = await getSetup();
  const project = await getProject(projectKey);
  if (!project.exists) {
    return { ok: false, lines: [fail(`Project ${projectKey} not found. Run "Create / verify project" first.`)] };
  }
  const types = await getIssueTypes(projectKey);
  const typeIds = [types.taskId, types.subtaskId].filter(Boolean);
  if (!typeIds.length) return { ok: false, lines: [fail('No work types found; run "Create / verify project" first.')] };

  // Read the workflow for each work type we use (deduplicated by workflow id).
  const read = await jira(route`/rest/api/3/workflows`, {
    method: 'POST',
    body: { projectAndIssueTypes: typeIds.map((issueTypeId) => ({ projectId: String(project.id), issueTypeId: String(issueTypeId) })) },
  });
  let changedAny = false;
  if (!read.ok) {
    warnings.push(`Could not read workflows: ${errorText(read)}`);
  } else {
    const seen = new Set();
    for (const wf of read.data?.workflows || []) {
      if (seen.has(wf.id)) continue;
      seen.add(wf.id);
      const r = await patchWorkflow({ readResponse: read.data, workflow: wf, project, createdBySetup: !!setup.project?.createdBySetup });
      lines.push(...r.lines);
      warnings.push(...r.warnings);
      changedAny = changedAny || r.changed;
    }
    if (!seen.size) warnings.push('No workflows returned for the project work types.');
  }

  // Verify by name, per work type.
  const verify = await projectStatusNames(projectKey);
  let allPresent = false;
  if (verify.ok) {
    allPresent = typeIds.every((id) =>
      REQUIRED_STATUSES.every((r) => (verify.byType[id] || []).some((n) => lower(n) === lower(r.name)))
    );
    for (const id of typeIds) {
      const names = verify.byType[id] || [];
      const missing = REQUIRED_STATUSES.filter((r) => !names.some((n) => lower(n) === lower(r.name))).map((r) => r.name);
      const typeName = id === types.taskId ? types.taskName : types.subtaskName;
      if (missing.length) lines.push(warn(`${typeName}: missing ${missing.join(', ')} (currently: ${names.join(', ') || 'unknown'}).`));
      else lines.push(ok(`${typeName}: ${REQUIRED_STATUSES.map((r) => r.name).join(' and ')} available.`));
    }
  } else if (changedAny) {
    lines.push(info('Changes applied; could not re-read project statuses to verify.'));
  }

  warnings.forEach((w) => lines.push(warn(w)));
  const checklist = allPresent ? [] : statusChecklist(projectKey);
  await updateSetup({ statusesCreated: allPresent, statusChecklist: checklist }, { step: 'statuses', warnings });
  if (!allPresent) lines.push(info('Manual checklist shown below. The app keeps working with fallback statuses meanwhile.'));
  return { ok: allPresent, lines, checklist };
}
