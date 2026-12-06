// Thin wrappers around @forge/api product requests for the intake workstream.
//
// Why not use shared/jira.js for everything? shared/jira.js (lead-owned) covers transitions and
// issue properties; we import those. The helpers below add JSON handling, a consistent result
// shape ({ ok, status, data, text }) and the "user if possible, else app" requester used by the
// Rovo actions.

import api, { route } from '@forge/api';

/** Requester that acts as the app (triggers, writes). */
export const asApp = () => api.asApp();

/**
 * Requester for Rovo action reads. Prefers the invoking user so Jira enforces their permissions
 * (a user who cannot see a case cannot read it through the agent). If the runtime cannot provide
 * a user context, it falls back to the app and logs a warning; see docs/intake.md "Security".
 */
export function asUserOrApp() {
  // The fallback is decided per request: asUser() may only fail when a request is made
  // (for example when no user token exists for this invocation), not when it is constructed.
  return {
    async requestJira(path, options) {
      try {
        return await api.asUser().requestJira(path, options);
      } catch (err) {
        console.warn('[intake] asUser() request failed; retrying as app:', err?.message);
        return api.asApp().requestJira(path, options);
      }
    },
  };
}

/** Perform a product request and parse the JSON body (if any). Never throws for HTTP errors. */
async function call(fn, path, options) {
  const res = await fn(path, options);
  const text = res.status === 204 ? '' : await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  return { ok: res.ok, status: res.status, data, text };
}

const jsonInit = (method, body) => ({
  method,
  headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body),
});

/** Jira request. `requester` is api.asApp() / api.asUser(). */
export const jira = (requester, path, method = 'GET', body) =>
  call((p, o) => requester.requestJira(p, o), path, method === 'GET' ? { headers: { Accept: 'application/json' } } : jsonInit(method, body));

/** Confluence request (always as the app; see the brief publisher). */
export const confluence = (requester, path, method = 'GET', body) =>
  call((p, o) => requester.requestConfluence(p, o), path, method === 'GET' ? { headers: { Accept: 'application/json' } } : jsonInit(method, body));

/** Post a comment (ADF body) on an issue as the app. Returns the call result. */
export function addComment(issueKey, adfDoc) {
  return jira(asApp(), route`/rest/api/3/issue/${issueKey}/comment`, 'POST', { body: adfDoc });
}

/** Site base URL (e.g. https://example.atlassian.net), or null. */
export async function getSiteUrl(requester = asApp()) {
  const r = await jira(requester, route`/rest/api/3/serverInfo`);
  return r.ok ? r.data?.baseUrl || null : null;
}

export { route };
