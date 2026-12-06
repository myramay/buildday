// Shared Jira helpers — lead-owned. Use from Forge functions (asApp/asUser).
import api, { route } from '@forge/api';

/** Transition an issue to the first status in `targetNames` that has an available transition.
 *  Returns { ok, status } or { ok:false, available:[names] }. Never throws for "no transition". */
export async function transitionToFirst(issueKey, targetNames, actor = 'app') {
  const req = actor === 'user' ? api.asUser() : api.asApp();
  const res = await req.requestJira(route`/rest/api/3/issue/${issueKey}/transitions`);
  if (!res.ok) return { ok: false, error: `transitions ${res.status}`, available: [] };
  const { transitions = [] } = await res.json();
  const lower = (s) => (s || '').toLowerCase();
  for (const name of targetNames) {
    const t = transitions.find((tr) => lower(tr.to?.name) === lower(name) || lower(tr.name) === lower(name));
    if (t) {
      const r = await req.requestJira(route`/rest/api/3/issue/${issueKey}/transitions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transition: { id: t.id } }),
      });
      if (r.ok) return { ok: true, status: t.to?.name || name };
    }
  }
  return { ok: false, available: transitions.map((t) => t.to?.name) };
}

export async function getIssueProperty(issueKey, propKey, actor = 'app') {
  const req = actor === 'user' ? api.asUser() : api.asApp();
  const res = await req.requestJira(route`/rest/api/3/issue/${issueKey}/properties/${propKey}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`property ${propKey} ${res.status}`);
  return (await res.json()).value;
}

export async function setIssueProperty(issueKey, propKey, value, actor = 'app') {
  const req = actor === 'user' ? api.asUser() : api.asApp();
  const res = await req.requestJira(route`/rest/api/3/issue/${issueKey}/properties/${propKey}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(value),
  });
  if (!res.ok) throw new Error(`set property ${propKey} ${res.status}: ${await res.text()}`);
}
