// Teamwork Graph connector (stretch goal). See docs/intake.md "Teamwork Graph".
//
// - graph:connector module `constellate-graph` declares objectTypes [atlassian:document].
// - A site/org admin clicks Connect (Admin → Apps → Connected apps → Constellate → Connections).
//   Forge then calls onConnectionChange({action:'CREATED', connectionId, name}); we store the
//   connectionId in KVS.
// - After each pre-assessment brief, pushBriefToGraph() upserts one atlassian:document for it,
//   associated with the case work item (associationType "issueIdOrKeys").
//
// Guard rails:
// - No connection yet → skip (the brief still works).
// - Any SDK error → log and return {pushed:false}; never throws into the brief flow.
// - Only the title, link and timestamps are sent. No rating data, scores or free text go into
//   Teamwork Graph (the connector policy excludes health data; ours is synthetic, but the
//   integration is built so that it would stay metadata-only with real data too).

import { kvs } from '@forge/kvs';
import { graph } from '@forge/teamwork-graph';
import { INTAKE_KVS } from '../intake/config.js';
import { buildBriefDocument } from './document.js';

export { buildBriefDocument };

/** graph:connector datasource.onConnectionChange handler. */
export async function onConnectionChange(request) {
  try {
    const action = request?.action;
    if (action === 'CREATED' || action === 'UPDATED') {
      await kvs.set(INTAKE_KVS.twgConnection, request.connectionId);
      return { success: true, message: `Constellate connection ${action.toLowerCase()}.` };
    }
    if (action === 'DELETED') {
      await kvs.delete(INTAKE_KVS.twgConnection);
      return { success: true, message: 'Constellate connection deleted.' };
    }
    console.warn('[graph] unknown connection action', action);
    return { success: true, message: `Ignored action ${action}.` };
  } catch (err) {
    console.error('[graph] onConnectionChange failed', err);
    return { success: false, message: 'Connection change failed.' };
  }
}

/** Push (upsert) the brief document. Never throws. */
export async function pushBriefToGraph(brief) {
  try {
    if (!brief?.url) return { pushed: false, reason: 'no page URL' };
    let connectionId = null;
    try {
      connectionId = await kvs.get(INTAKE_KVS.twgConnection);
    } catch (err) {
      return { pushed: false, reason: `storage unavailable: ${err.message}` };
    }
    if (!connectionId) return { pushed: false, reason: 'Teamwork Graph connector not connected by an admin yet' };
    const res = await graph.setObjects({ objects: [buildBriefDocument(brief)], connectionId });
    if (!res?.success) {
      console.warn('[graph] setObjects failed', res?.error, JSON.stringify(res?.results?.rejected || []));
      return { pushed: false, reason: res?.error || 'rejected by Teamwork Graph' };
    }
    const rejected = res.results?.rejected || [];
    if (rejected.length) {
      console.warn('[graph] object rejected', JSON.stringify(rejected));
      return { pushed: false, reason: 'object rejected by Teamwork Graph' };
    }
    return { pushed: true };
  } catch (err) {
    console.warn('[graph] push skipped after error', err?.message);
    return { pushed: false, reason: err?.message || 'unknown error' };
  }
}
