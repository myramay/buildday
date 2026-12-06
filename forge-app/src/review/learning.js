// Learning from clinician reviews: retrain the scoring agent's learned layer and keep the scoring
// service in sync. Forge storage (KVS `learning:state`) is the source of truth for which model a site
// uses; the scoring service only caches it (its disk is wiped on redeploys), so every read re-syncs.
import api from '@forge/api';
import { kvs } from '@forge/kvs';

export const LEARNING_KEY = 'learning:state';
export const REMOTE_KEY = 'constellate-remote';
const HISTORY_MAX = 40;
const REMOTE_TIMEOUT_MS = 15000;

/** Clinician-reviewed elements that carry the engine's measurements -> training examples. Pure. */
export function examplesFromRecords(records) {
  const out = [];
  for (const r of records || []) {
    if (!r || r.decision === 'rejected' || !Array.isArray(r.elements)) continue;
    const group = String(r.issueId || r.issueKey || r.runId || '');
    for (const e of r.elements) {
      if (!e || typeof e.final_score !== 'number' || typeof e.rule_score !== 'number') continue;
      if (!e.measurements || typeof e.measurements !== 'object') continue;
      out.push({ element_id: e.element_id, measurements: e.measurements, rule_score: e.rule_score, final_score: e.final_score, group });
    }
  }
  return out;
}

/** How many reviewed drawings can be learned from. Pure. */
export function learnableReviews(records) {
  return new Set(examplesFromRecords(records).map((x) => x.group)).size;
}

export function emptyState() {
  return { schema: 1, mode: 'learned', model: null, history: [] };
}

/** Append a retrain result to the history (newest last, capped). Pure. */
export function withHistory(state, entry) {
  const history = [...(state.history || []), entry].slice(-HISTORY_MAX);
  return { ...state, history };
}

/** A short, judge-readable summary of one retrain report. Pure. */
export function historyEntry(report, { at, modelId, activated }) {
  const acc = report?.heldout_agreement || {};
  return {
    at,
    reviews: report?.reviews ?? 0,
    elements: report?.elements ?? 0,
    rules: acc.rules ?? null,
    pretrained: acc.pretrained ?? null,
    retrained: acc.retrained ?? null,
    activated: !!activated,
    modelId: modelId || null,
    reason: report?.reason || '',
  };
}

export async function loadState() {
  return (await kvs.get(LEARNING_KEY)) || emptyState();
}

async function callRemote(path, body, timeoutMs = REMOTE_TIMEOUT_MS) {
  let timer;
  const timeout = new Promise((_, rej) => {
    timer = setTimeout(() => rej(new Error('The scoring service did not answer in time.')), timeoutMs);
  });
  const res = await Promise.race([
    api.invokeRemote(REMOTE_KEY, {
      path,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
    }),
    timeout,
  ]).finally(() => clearTimeout(timer));
  let json = null;
  try {
    json = await res.json();
  } catch (e) {
    json = null;
  }
  if (!res.ok || !json?.ok) {
    const msg = json?.error?.message || `The scoring service returned HTTP ${res.status}.`;
    throw new Error(msg);
  }
  return json;
}

/**
 * Retrain from every stored review. The service only switches the agent to the new model when it beats
 * the rules and the current model on reviews it did not train on; Forge records the outcome either way.
 */
export async function retrain(records, { now = new Date(), timeoutMs = REMOTE_TIMEOUT_MS } = {}) {
  const state = await loadState();
  const examples = examplesFromRecords(records);
  if (!examples.length) {
    return { ok: true, skipped: true, reason: 'No reviewed drafts with engine measurements yet.', state };
  }
  const res = await callRemote('/forge/learning/train', { examples, current: state.model }, timeoutMs);
  const activated = !!res.model;
  let next = activated ? { ...state, model: res.model } : state;
  next = withHistory(next, historyEntry(res.report, { at: now.toISOString(), modelId: res.model?.id || state.model?.id, activated }));
  next.lastTrainedAt = now.toISOString();
  next.lastTrainedReviews = res.report?.reviews ?? 0;
  await kvs.set(LEARNING_KEY, next);
  return { ok: true, activated, report: res.report, active: res.active, state: next };
}

/** Make sure the scoring service uses the model Forge has on record (it forgets on redeploy). */
export async function syncRemote(state) {
  const status = await callRemote('/forge/learning/sync', {});
  const wantId = state.mode === 'rules' ? 'rules-ccf-1.0' : state.model?.id || null;
  const haveId = status.active?.id || null;
  const inSync = status.mode === state.mode && (state.mode === 'rules' || !wantId || haveId === wantId);
  if (inSync) return { synced: false, remote: status };
  const fixed = await callRemote('/forge/learning/sync', { mode: state.mode, model: state.mode === 'rules' ? null : state.model });
  return { synced: true, remote: fixed };
}

export async function setMode(mode) {
  if (mode !== 'learned' && mode !== 'rules') throw new Error('Unknown scoring mode.');
  const state = { ...(await loadState()), mode };
  await kvs.set(LEARNING_KEY, state);
  const remote = await callRemote('/forge/learning/sync', { mode, model: mode === 'rules' ? null : state.model });
  return { state, remote };
}

/** Dashboard view of the learning state (model weights left out). Pure. */
export function learningSummary(state, records, remote) {
  const m = state.model;
  return {
    mode: state.mode,
    active:
      state.mode === 'rules'
        ? { kind: 'rules', label: 'Rules only (learned layer switched off)' }
        : m
          ? { kind: 'clinic', id: m.id, label: `Retrained on ${m.trained_on?.reviews ?? '?'} clinician-reviewed drawings`, trainedOn: m.trained_on || {} }
          : { kind: 'pretrained', label: 'Pre-trained on synthetic drawings (no clinic retraining yet)' },
    learnableReviews: learnableReviews(records),
    lastTrainedAt: state.lastTrainedAt || null,
    lastTrainedReviews: state.lastTrainedReviews ?? 0,
    history: state.history || [],
    remote: remote || null,
  };
}
