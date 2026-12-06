// Rovo action handlers for the Intake Coordinator (and any agent that uses the
// constellate-case-intake skill).
//
// Every handler:
//  - takes `caseKey` (optional); defaults to payload.context.jira.issueKey (the open work item)
//  - accepts a case, any of its child items, or the referral, and resolves it to the case
//  - returns a JSON object with a human-readable `message`; errors are returned (not thrown) so
//    the agent can explain them instead of failing silently
//  - only ever describes synthetic data and draft scores for clinician review

import { kvs } from '@forge/kvs';
import { INTAKE_KVS, CONFLICT_THRESHOLD_DEFAULT } from './config.js';
import { checkCompleteness, compareInformants, buildTeacherReminder, summarizeCaseStatus } from './logic.js';
import { resolveCaseKey, loadCaseContext, CaseLookupError } from './case-context.js';
import { asUserOrApp } from './jira-api.js';
import { generateBrief } from '../brief/publish.js';

/** Pull the case key from the inputs or the Rovo context. */
export function keyFromPayload(payload = {}) {
  return payload.caseKey || payload.issueKey || payload.context?.jira?.issueKey || null;
}

async function threshold(payload) {
  const fromInput = Number(payload?.threshold);
  if (Number.isFinite(fromInput) && fromInput > 0) return fromInput;
  try {
    const stored = Number(await kvs.get(INTAKE_KVS.conflictThreshold));
    if (Number.isFinite(stored) && stored > 0) return stored;
  } catch {
    /* fall through to default */
  }
  return CONFLICT_THRESHOLD_DEFAULT;
}

/** Shared wrapper: resolve key, load context, run `fn(ctx)`, turn errors into messages. */
async function withCase(payload, fn) {
  const raw = keyFromPayload(payload);
  if (!raw) {
    return { error: true, message: 'Which case? Give a case key such as CNST-10, or open the case work item and ask again.' };
  }
  try {
    const requester = asUserOrApp();
    const caseKey = await resolveCaseKey(requester, raw);
    const ctx = await loadCaseContext(requester, caseKey);
    return await fn(ctx, requester);
  } catch (err) {
    if (err instanceof CaseLookupError) return { error: true, message: err.message };
    console.error('[intake] action failed', err);
    return { error: true, message: `Something went wrong reading the case: ${err.message}` };
  }
}

/** action: check-case-completeness (GET) */
export async function checkCaseCompleteness(payload) {
  return withCase(payload, async (ctx) => checkCompleteness(ctx));
}

/** action: flag-informant-conflicts (GET) */
export async function flagInformantConflicts(payload) {
  const t = await threshold(payload);
  return withCase(payload, async (ctx) => ({
    caseKey: ctx.caseKey,
    childRef: ctx.caseData?.childRef || null,
    ...compareInformants(ctx.caseData?.parentRatings, ctx.caseData?.teacherRatings, t),
    synthetic: true,
  }));
}

/** action: draft-teacher-reminder (GET) — returns text only; nothing is sent. */
export async function draftTeacherReminder(payload) {
  return withCase(payload, async (ctx) => buildTeacherReminder(ctx));
}

/** action: summarize-case-status (GET) */
export async function summarizeCase(payload) {
  const t = await threshold(payload);
  return withCase(payload, async (ctx) => {
    const s = summarizeCaseStatus(ctx, { threshold: t });
    return { ...s, message: s.summary };
  });
}

/** action: generate-preassessment-brief (CREATE) */
export async function generatePreassessmentBrief(payload) {
  const t = await threshold(payload);
  return withCase(payload, async (ctx) => generateBrief(ctx, { threshold: t }));
}
