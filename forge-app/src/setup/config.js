// App configuration in Forge KVS (docs/contracts.md §5):
//   config:projectKey          "CNST"
//   config:confluenceSpaceKey  "CNST"
//   config:setup               { completedAt, statusesCreated, warnings[], ...per-step details }
// Extra per-step details live inside config:setup so the contract's key list does not change.

import { kvs } from '@forge/kvs';
import { KVS, PROJECT_KEY_DEFAULT } from '../shared/constants.js';

export async function getProjectKey() {
  return (await kvs.get(KVS.projectKey)) || PROJECT_KEY_DEFAULT;
}

export async function getSetup() {
  return (await kvs.get(KVS.setup)) || { completedAt: null, statusesCreated: false, warnings: [] };
}

/**
 * Merge `patch` into config:setup. `warningsFor` replaces the warnings previously recorded by
 * that step (warnings are stored as "step: message" strings so re-running a step stays tidy).
 */
export async function updateSetup(patch = {}, { step, warnings } = {}) {
  const cur = await getSetup();
  const next = { ...cur, ...patch };
  if (step) {
    const others = (cur.warnings || []).filter((w) => !w.startsWith(`${step}: `));
    next.warnings = [...others, ...(warnings || []).map((w) => `${step}: ${w}`)];
  }
  next.updatedAt = new Date().toISOString();
  if (next.project?.key && !next.completedAt) next.completedAt = next.updatedAt;
  await kvs.set(KVS.setup, next);
  return next;
}

/** Project keys: uppercase letter followed by 1–9 uppercase letters/digits (Jira's rule). */
export function validProjectKey(key) {
  return /^[A-Z][A-Z0-9]{1,9}$/.test(String(key || ''));
}

/** Confluence space keys: letters/digits only. */
export function validSpaceKey(key) {
  return /^[A-Za-z0-9]{1,255}$/.test(String(key || ''));
}
