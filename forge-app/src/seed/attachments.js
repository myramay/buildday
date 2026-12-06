// Upload a file to a Jira work item from a Forge function.
//
// POST /rest/api/3/issue/{key}/attachments (write:jira-work) — the docs require the header
// "X-Atlassian-Token: no-check" and the multipart part name "file".
//
// Strategy 1: the runtime's global FormData + Blob (nodejs24.x is a standard Node 24 runtime), letting
//             fetch generate the multipart boundary — we must NOT set Content-Type ourselves.
// Strategy 2: a hand-built multipart body (Buffer) with an explicit boundary, in case the Forge fetch
//             proxy does not serialise FormData. Both are tried in that order; the method that worked
//             is reported so the setup page can show it.

import { route } from '@forge/api';
import { jira, errorText } from '../setup/http.js';

/** Build a multipart/form-data body by hand. Exported for unit tests. */
export function buildMultipart(filename, bytes, mime, boundary = `----constellate${Date.now().toString(16)}`) {
  const safeName = String(filename).replace(/["\r\n]/g, '_');
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${safeName}"\r\nContent-Type: ${mime}\r\n\r\n`,
    'utf8'
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
  return { body: Buffer.concat([head, Buffer.from(bytes), tail]), contentType: `multipart/form-data; boundary=${boundary}` };
}

function firstAttachment(res) {
  const list = Array.isArray(res.data) ? res.data : [];
  return list[0] || null;
}

/**
 * Upload `bytes` (Buffer/Uint8Array) as `filename`. Returns { ok, id, method, error }.
 * actor: 'user' (default — the admin running setup) or 'app'.
 */
export async function uploadAttachment(issueKey, filename, bytes, mime = 'image/png', actor = 'user') {
  const errors = [];
  if (typeof FormData !== 'undefined' && typeof Blob !== 'undefined') {
    const form = new FormData();
    form.append('file', new Blob([bytes], { type: mime }), filename);
    const res = await jira(
      route`/rest/api/3/issue/${issueKey}/attachments`,
      { method: 'POST', body: form, headers: { 'X-Atlassian-Token': 'no-check' } },
      actor
    );
    const att = res.ok && firstAttachment(res);
    if (att) return { ok: true, id: String(att.id), method: 'formdata' };
    errors.push(`FormData: ${errorText(res)}`);
  }
  const { body, contentType } = buildMultipart(filename, bytes, mime);
  const res = await jira(
    route`/rest/api/3/issue/${issueKey}/attachments`,
    { method: 'POST', body, headers: { 'X-Atlassian-Token': 'no-check', 'Content-Type': contentType } },
    actor
  );
  const att = res.ok && firstAttachment(res);
  if (att) return { ok: true, id: String(att.id), method: 'multipart' };
  errors.push(`multipart: ${errorText(res)}`);
  return { ok: false, id: null, method: null, error: errors.join(' | ') };
}

/** Find an existing attachment by filename (for idempotent re-runs). */
export async function findAttachment(issueKey, filename) {
  const res = await jira(route`/rest/api/3/issue/${issueKey}?fields=attachment`);
  if (!res.ok) return null;
  const att = (res.data?.fields?.attachment || []).find((a) => a.filename === filename);
  return att ? String(att.id) : null;
}
