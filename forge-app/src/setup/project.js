// Step 1 — "Create / verify project".
//
// Creates the Jira project (default key CNST, name "Constellate Evaluations (Synthetic)") or adopts
// an existing project with the given key, checks it has a standard work type (Task) and a sub-task
// type, and stores config:projectKey in KVS.
//
// REST (Jira Cloud v3, verified against the OpenAPI spec):
//   GET  /rest/api/3/project/{key}                          read:jira-work
//   POST /rest/api/3/project                                manage:jira-configuration (Administer Jira)
//   GET  /rest/api/3/issue/createmeta/{key}/issuetypes      read:jira-work
//   GET  /rest/api/3/myself                                 read:jira-user

import { kvs } from '@forge/kvs';
import { route } from '@forge/api';
import { KVS, PROJECT_NAME_DEFAULT } from '../shared/constants.js';
import { jira, errorText, ok, warn, fail, info } from './http.js';
import { updateSetup, validProjectKey } from './config.js';

// Templates to try, in order. All are listed in the "Create project" docs table.
//  1. Company-managed Kanban (software): Task + Sub-task, one simplified workflow per project.
//  2. Team-managed Kanban (software): Task + Subtask, project-scoped workflow.
//  3. Company-managed business project, for sites without the software project type.
export const PROJECT_TEMPLATES = [
  { projectTypeKey: 'software', projectTemplateKey: 'com.pyxis.greenhopper.jira:gh-simplified-kanban-classic' },
  { projectTypeKey: 'software', projectTemplateKey: 'com.pyxis.greenhopper.jira:gh-simplified-agility-kanban' },
  { projectTypeKey: 'business', projectTemplateKey: 'com.atlassian.jira-core-project-templates:jira-core-simplified-project-management' },
];

/** Find the Task (standard) and sub-task work types for a project. */
export async function getIssueTypes(projectKey) {
  const res = await jira(route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes?maxResults=50`);
  if (!res.ok) return { ok: false, error: errorText(res) };
  const types = res.data?.issueTypes || res.data?.values || [];
  const standard = types.filter((t) => !t.subtask);
  const task = standard.find((t) => t.name === 'Task') || standard.find((t) => !/epic/i.test(t.name)) || null;
  const sub = types.find((t) => t.subtask) || null;
  return {
    ok: true,
    taskId: task?.id || null,
    taskName: task?.name || null,
    subtaskId: sub?.id || null,
    subtaskName: sub?.name || null,
    all: types.map((t) => ({ id: t.id, name: t.name, subtask: !!t.subtask })),
  };
}

export async function getProject(projectKey) {
  const res = await jira(route`/rest/api/3/project/${projectKey}`);
  if (res.status === 404) return { exists: false };
  if (!res.ok) return { exists: false, error: errorText(res) };
  const p = res.data;
  return { exists: true, id: String(p.id), key: p.key, name: p.name, style: p.style || null, projectTypeKey: p.projectTypeKey };
}

async function createProject(projectKey, accountId, lines) {
  // eslint-disable-next-line no-labels
  templates: for (const tpl of PROJECT_TEMPLATES) {
    for (const name of [PROJECT_NAME_DEFAULT, `${PROJECT_NAME_DEFAULT} ${projectKey}`]) {
      for (const assigneeType of ['UNASSIGNED', undefined]) {
        const body = {
          key: projectKey,
          name,
          description: 'Synthetic demo project created by Constellate Setup. Pseudonymous SYN- references only; no real people.',
          leadAccountId: accountId,
          ...tpl,
        };
        if (assigneeType) body.assigneeType = assigneeType;
        const res = await jira(route`/rest/api/3/project`, { method: 'POST', body });
        if (res.ok) {
          lines.push(ok(`Created project ${projectKey} "${name}" (${tpl.projectTemplateKey.split(':')[1]}).`));
          return { ok: true, template: tpl.projectTemplateKey };
        }
        const msg = errorText(res);
        if (res.status === 401 || res.status === 403) {
          lines.push(fail(`Not allowed to create projects (${msg}). You need the Jira admin (Administer Jira) permission.`));
          return { ok: false };
        }
        // Retry rules: name clash -> try the alternate name; assigneeType rejected -> retry without it.
        if (/projectName|name/i.test(msg) && /exist|use/i.test(msg)) break;
        if (assigneeType && /assignee/i.test(msg)) continue;
        lines.push(info(`Template ${tpl.projectTemplateKey.split(':')[1]} not usable: ${msg}`));
        continue templates; // eslint-disable-line no-labels
      }
    }
  }
  lines.push(fail('Could not create the project with any supported template.'));
  return { ok: false };
}

/**
 * Create or adopt the project. Idempotent: if the project exists it is verified and reused.
 * Returns { ok, lines, project, issueTypes }.
 */
export async function ensureProject({ projectKey, accountId }) {
  const lines = [];
  const key = String(projectKey || '').trim().toUpperCase();
  if (!validProjectKey(key)) {
    return { ok: false, lines: [fail(`"${projectKey}" is not a valid project key (A–Z then letters/digits, 2–10 chars).`)] };
  }

  let project = await getProject(key);
  let createdBySetup = false;
  if (project.error) lines.push(warn(`Could not read project ${key}: ${project.error}`));
  if (!project.exists) {
    let lead = accountId;
    if (!lead) {
      const me = await jira(route`/rest/api/3/myself`);
      lead = me.data?.accountId;
    }
    const created = await createProject(key, lead, lines);
    if (!created.ok) return { ok: false, lines };
    createdBySetup = true;
    project = await getProject(key);
    if (!project.exists) {
      lines.push(fail(`Project ${key} was created but cannot be read back yet; press the button again in a few seconds.`));
      return { ok: false, lines };
    }
  } else {
    lines.push(ok(`Using existing project ${project.key} "${project.name}".`));
  }

  const types = await getIssueTypes(key);
  const warnings = [];
  if (!types.ok) {
    warnings.push(`Could not read work types: ${types.error}`);
  } else {
    if (types.taskId) lines.push(ok(`Case work type: ${types.taskName} (id ${types.taskId}).`));
    else warnings.push('No standard work type (Task) found in the project.');
    if (types.subtaskId) lines.push(ok(`Child work type: ${types.subtaskName} (id ${types.subtaskId}).`));
    else warnings.push('No sub-task work type found. Enable sub-tasks (Settings → Work items → Sub-tasks) and re-run.');
  }
  warnings.forEach((w) => lines.push(warn(w)));

  await kvs.set(KVS.projectKey, key);
  const prev = (await kvs.get(KVS.setup))?.project || {};
  await updateSetup(
    {
      project: {
        key,
        id: project.id,
        name: project.name,
        style: project.style,
        createdBySetup: createdBySetup || !!(prev.key === key && prev.createdBySetup),
        issueTypes: types.ok ? { taskId: types.taskId, subtaskId: types.subtaskId, subtaskName: types.subtaskName } : null,
      },
    },
    { step: 'project', warnings }
  );
  lines.push(info(`Saved config:projectKey = ${key}.`));
  return { ok: !!(types.ok && types.taskId && types.subtaskId), lines, project, issueTypes: types };
}
