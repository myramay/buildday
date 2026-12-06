// Status panel data: what is configured, read live from Jira + KVS.

import { kvs } from '@forge/kvs';
import { KVS, PROJECT_KEY_DEFAULT } from '../shared/constants.js';
import { getSetup } from './config.js';
import { getProject, getIssueTypes } from './project.js';
import { projectStatusNames } from './statuses.js';
import { REQUIRED_STATUSES, statusChecklist } from './workflow-patch.js';
import { jsmChecklist } from './jsm.js';
import { confluenceChecklist } from './confluence.js';
import { seedStates, seedSummary } from '../seed/runner.js';

const lower = (s) => String(s || '').toLowerCase();

export async function getStatus() {
  const storedKey = await kvs.get(KVS.projectKey);
  const projectKey = storedKey || PROJECT_KEY_DEFAULT;
  const spaceKey = (await kvs.get(KVS.confluenceSpaceKey)) || null;
  const setup = await getSetup();

  const project = await getProject(projectKey);
  let statuses = { checked: false, present: [], missing: REQUIRED_STATUSES.map((r) => r.name) };
  let issueTypes = null;
  if (project.exists) {
    const types = await getIssueTypes(projectKey);
    issueTypes = types.ok ? { task: types.taskName, subtask: types.subtaskName } : null;
    const names = await projectStatusNames(projectKey);
    if (names.ok) {
      const all = Object.values(names.byType).flat();
      const present = REQUIRED_STATUSES.map((r) => r.name).filter((n) => all.some((x) => lower(x) === lower(n)));
      statuses = { checked: true, present, missing: REQUIRED_STATUSES.map((r) => r.name).filter((n) => !present.includes(n)) };
    }
  }

  const seeded = await seedStates();
  const summary = seedSummary();
  return {
    syntheticNotice:
      'Synthetic demo only. Every case uses a pseudonymous SYN- reference and is labelled "synthetic". No real people or clinical records.',
    project: {
      key: projectKey,
      configured: !!storedKey,
      exists: !!project.exists,
      name: project.name || null,
      style: project.style || null,
      issueTypes,
    },
    statuses: { ...statuses, checklist: statuses.missing.length ? statusChecklist(projectKey) : [] },
    jsm: { ...(setup.jsm || {}), checklist: setup.jsm?.automated ? [] : jsmChecklist(projectKey) },
    confluence: { spaceKey, ...(setup.confluence || {}), checklist: setup.confluence?.available ? [] : confluenceChecklist(spaceKey || 'CNST') },
    seed: {
      engine: summary.engine,
      drawingSource: summary.drawingSource,
      generatedAt: summary.generatedAt,
      plannedCases: summary.cases,
      problems: summary.problems,
      loaded: seeded,
    },
    warnings: setup.warnings || [],
    updatedAt: setup.updatedAt || null,
  };
}
