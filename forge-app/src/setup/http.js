// Small wrappers around @forge/api product requests that never throw on HTTP errors.
// Every call returns { ok, status, data, text } so setup steps can report precise results.
//
// Actor choice: the Setup page is only reachable by Jira admins (jira:adminPage), so admin-level
// calls (create project, statuses, workflows, request types, spaces) run asUser() — the admin's own
// permissions. Storage (KVS) is always app-scoped.

import api from '@forge/api';

function requester(actor) {
  return actor === 'app' ? api.asApp() : api.asUser();
}

async function call(product, actor, path, { method = 'GET', body, headers = {} } = {}) {
  const init = { method, headers: { Accept: 'application/json', ...headers } };
  if (body !== undefined) {
    if (typeof body === 'string' || body instanceof Uint8Array || (typeof FormData !== 'undefined' && body instanceof FormData)) {
      init.body = body;
    } else {
      init.body = JSON.stringify(body);
      init.headers['Content-Type'] = 'application/json';
    }
  }
  try {
    const r = requester(actor);
    const res = product === 'confluence' ? await r.requestConfluence(path, init) : await r.requestJira(path, init);
    const text = await res.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }
    return { ok: res.ok, status: res.status, data, text: text.slice(0, 2000) };
  } catch (err) {
    // Proxy errors (e.g. product not installed, missing consent) surface here.
    return { ok: false, status: 0, data: null, text: String(err?.message || err) };
  }
}

export const jira = (path, opts, actor = 'user') => call('jira', actor, path, opts);
export const confluence = (path, opts, actor = 'user') => call('confluence', actor, path, opts);

/** Best-effort human-readable error from a Jira/JSM/Confluence error body. */
export function errorText(res) {
  const d = res?.data;
  if (d) {
    const parts = [];
    if (Array.isArray(d.errorMessages)) parts.push(...d.errorMessages);
    if (d.errors && typeof d.errors === 'object' && !Array.isArray(d.errors))
      parts.push(...Object.entries(d.errors).map(([k, v]) => `${k}: ${v}`));
    if (Array.isArray(d.errors)) parts.push(...d.errors.map((e) => e.message || e.title || JSON.stringify(e)));
    if (d.message) parts.push(d.message);
    if (d.errorMessage) parts.push(d.errorMessage);
    if (parts.length) return `HTTP ${res.status}: ${parts.join('; ')}`;
  }
  return `HTTP ${res?.status}: ${(res?.text || '').slice(0, 300)}`;
}

/** Result-line helpers used by every step: { level: 'ok' | 'warn' | 'error' | 'info', text }. */
export const ok = (text) => ({ level: 'ok', text });
export const warn = (text) => ({ level: 'warn', text });
export const fail = (text) => ({ level: 'error', text });
export const info = (text) => ({ level: 'info', text });
