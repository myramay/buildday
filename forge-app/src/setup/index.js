// Resolver for the "Constellate Setup" admin page (function key `setup-resolver`).
//
// The lead wires this into forge-app/src/index.js:
//   export { setupHandler } from './setup';
// and the manifest function `setup-resolver` uses `handler: index.setupHandler`.
//
// Every resolver returns { ok, lines: [{level, text}], ... } so the UI can show per-step results.
// Steps are idempotent: pressing a button again verifies and only fills in what is missing.

import Resolver from '@forge/resolver';
import { getStatus } from './status.js';
import { ensureProject } from './project.js';
import { ensureStatuses } from './statuses.js';
import { ensureJsm } from './jsm.js';
import { ensureConfluence } from './confluence.js';
import { getProjectKey } from './config.js';
import { seedSummary, runSeedStep, runRemoveStep } from '../seed/runner.js';
import { recallPlan, runRecallStep } from '../seed/recall.js';
import { fail } from './http.js';

const resolver = new Resolver();

/** Wrap a resolver so unexpected exceptions still come back as a readable result line. */
const safe = (fn) => async (req) => {
  try {
    return await fn(req);
  } catch (err) {
    console.error('setup resolver error', err);
    return { ok: false, lines: [fail(`Unexpected error: ${err?.message || err}`)] };
  }
};

resolver.define('getStatus', safe(async () => ({ ok: true, status: await getStatus() })));

resolver.define(
  'createProject',
  safe(async ({ payload, context }) => ensureProject({ projectKey: payload?.projectKey || (await getProjectKey()), accountId: context?.accountId }))
);

resolver.define('createStatuses', safe(async () => ensureStatuses()));

resolver.define(
  'createJsm',
  safe(async ({ context }) => ensureJsm({ accountId: context?.accountId, casesProjectKey: await getProjectKey() }))
);

resolver.define('setupConfluence', safe(async ({ payload }) => ensureConfluence({ spaceKey: payload?.spaceKey })));

resolver.define('seedPlan', safe(async () => ({ ok: true, ...seedSummary() })));

resolver.define(
  'seedStep',
  safe(async ({ payload, context }) => runSeedStep({ index: Number(payload?.index), accountId: context?.accountId }))
);

resolver.define('removeStep', safe(async () => runRemoveStep()));

// Optional: recall trials (immediate + delayed recall work items with drawings) for the demo cases.
resolver.define('recallPlan', safe(async () => recallPlan()));
resolver.define('recallStep', safe(async ({ payload }) => runRecallStep({ index: Number(payload?.index) })));

export const setupHandler = resolver.getDefinitions();
