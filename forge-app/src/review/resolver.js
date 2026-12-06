// Resolver for the Constellate Review issue panel and the Scoring Agreement dashboard
// (function keys `review-resolver` and `dashboard-resolver`, contracts §7).
import Resolver from '@forge/resolver';
import api, { route } from '@forge/api';
import { kvs, WhereConditions } from '@forge/kvs';
import { ANNOTATED_PREFIX, KVS, PROPS, STATUS, DECISIONS } from '../shared/constants.js';
import { getIssueProperty, transitionToFirst } from '../shared/jira.js';
import {
  PanelError,
  ReviewValidationError,
  trustedIssueKey,
  buildReviewRecord,
  buildSummaryAdf,
  draftElements,
  isScoreItem,
  summaryLine,
} from './logic.js';
import { CHECK_FIRST, computeElementHistory, computeMetrics } from './metrics.js';

const MAX_IMAGE_BYTES = 3.5 * 1024 * 1024; // keep the invoke response well under the 5 MB payload limit
const ISSUE_FIELDS = 'summary,labels,status,parent,attachment';

async function fetchIssue(issueKey) {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}?fields=${ISSUE_FIELDS}`);
  if (res.status === 404) throw new PanelError('NOT_FOUND', `Work item ${issueKey} was not found.`);
  if (!res.ok) throw new PanelError('JIRA_ERROR', `Could not load ${issueKey} (HTTP ${res.status}).`);
  return res.json();
}

function pickAnnotatedAttachment(draft, attachments = []) {
  const wanted = draft?.annotatedAttachmentId ? String(draft.annotatedAttachmentId) : null;
  if (wanted) {
    const hit = attachments.find((a) => String(a.id) === wanted);
    if (hit) return hit;
  }
  const annotated = attachments
    .filter((a) => typeof a.filename === 'string' && a.filename.startsWith(ANNOTATED_PREFIX))
    .sort((a, b) => Date.parse(b.created || 0) - Date.parse(a.created || 0));
  return annotated[0] || (wanted ? { id: wanted, filename: null, mimeType: 'image/png', size: null } : null);
}

/** Download an attachment and return it as a data: URI (UI Kit <Image> has no auth to fetch Jira media). */
async function loadAnnotatedImage(attachment) {
  if (!attachment) return { status: 'missing' };
  const base = {
    attachmentId: String(attachment.id),
    filename: attachment.filename || null,
    href: `/rest/api/3/attachment/content/${attachment.id}`,
  };
  if (attachment.size && attachment.size > MAX_IMAGE_BYTES) return { ...base, status: 'too_large' };
  try {
    let res = await api.asApp().requestJira(route`/rest/api/3/attachment/content/${attachment.id}?redirect=false`);
    if (!res.ok) res = await api.asApp().requestJira(route`/rest/api/3/attachment/content/${attachment.id}`);
    if (res.status === 404) return { ...base, status: 'missing' };
    if (!res.ok) return { ...base, status: 'error', message: `HTTP ${res.status}` };
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_IMAGE_BYTES) return { ...base, status: 'too_large' };
    const headerType = res.headers?.get?.('content-type');
    const mime = (attachment.mimeType || headerType || 'image/png').split(';')[0].trim();
    if (!mime.startsWith('image/')) return { ...base, status: 'error', message: `Unexpected type ${mime}` };
    return { ...base, status: 'ok', dataUri: `data:${mime};base64,${buf.toString('base64')}` };
  } catch (e) {
    return { ...base, status: 'error', message: String(e?.message || e) };
  }
}

function toErrorResult(e) {
  if (e instanceof ReviewValidationError) return { ok: false, error: { code: 'INVALID', message: e.message, details: e.details } };
  if (e instanceof PanelError) return { ok: false, error: { code: e.code, message: e.message } };
  console.error('review-resolver error', e);
  return { ok: false, error: { code: 'INTERNAL', message: 'Something went wrong. Try again, or reload the work item.' } };
}

export async function getReviewState({ payload, context }) {
  try {
    const issueKey = trustedIssueKey(payload, context);
    const issue = await fetchIssue(issueKey);
    const f = issue.fields || {};
    const base = {
      ok: true,
      issue: {
        id: String(issue.id),
        key: issue.key,
        summary: f.summary || '',
        status: f.status ? { name: f.status.name, category: f.status.statusCategory?.key || null } : null,
        caseKey: f.parent?.key || null,
      },
      currentUser: context?.accountId || null,
      isScoreItem: isScoreItem(f.labels),
      draft: null,
      annotatedImage: null,
      existingReview: null,
    };
    if (!base.isScoreItem) return base;

    const [draft, existingReview] = await Promise.all([
      getIssueProperty(issueKey, PROPS.draftScore, 'app'),
      kvs.get(KVS.review(String(issue.id))),
    ]);
    base.existingReview = existingReview || null;
    if (!draft || !draftElements(draft).length) return base;
    base.draft = draft;
    base.annotatedImage = await loadAnnotatedImage(pickAnnotatedAttachment(draft, f.attachment || []));
    return base;
  } catch (e) {
    return toErrorResult(e);
  }
}

/**
 * Run a write as the signed-in clinician. There is deliberately no fallback to the app actor:
 * a permission denial (401/403, or no transition available to this user) must surface to the
 * clinician instead of being silently performed with the app's broader permissions.
 */
async function asClinician(fn) {
  try {
    const r = await fn('user');
    return { ...r, actor: 'user' };
  } catch (e) {
    console.warn('asUser write failed', e?.message || e);
    return { ok: false, error: String(e?.message || e), actor: 'user' };
  }
}

async function postComment(issueKey, body, actor) {
  const req = actor === 'user' ? api.asUser() : api.asApp();
  const res = await req.requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ body }),
  });
  return res.ok ? { ok: true } : { ok: false, error: `comment ${res.status}` };
}

export async function saveReview({ payload, context }) {
  try {
    const issueKey = trustedIssueKey(payload, context);
    const reviewerAccountId = context?.accountId;
    if (!reviewerAccountId) throw new PanelError('NO_USER', 'Sign in to Jira to record a review.');

    const issue = await fetchIssue(issueKey);
    const f = issue.fields || {};
    if (!isScoreItem(f.labels)) throw new PanelError('NOT_SCORE_ITEM', 'This work item is not a complex figure scoring item.');
    const draft = await getIssueProperty(issueKey, PROPS.draftScore, 'app');
    if (!draft) throw new PanelError('NO_DRAFT', 'There is no draft score on this work item.');
    if (payload?.runId && draft.runId && payload.runId !== draft.runId) {
      throw new PanelError('STALE_DRAFT', 'The agent posted a newer draft while you were reviewing. Reload the panel to review the latest draft.');
    }

    const key = KVS.review(String(issue.id));
    const previous = await kvs.get(key);
    const record = buildReviewRecord({
      draft,
      input: payload,
      issue: { id: issue.id, key: issue.key, caseKey: f.parent?.key || null },
      reviewerAccountId,
      previous,
    });
    await kvs.set(key, record);

    let transition = { ok: null, skipped: true };
    if (record.decision !== DECISIONS.rejected) {
      try {
        transition = await asClinician((actor) => transitionToFirst(issueKey, STATUS.scored, actor));
      } catch (e) {
        transition = { ok: false, error: String(e?.message || e) };
      }
    }

    let comment;
    try {
      const adf = buildSummaryAdf(record, { transitioned: transition.skipped ? null : !!transition.ok });
      comment = await asClinician((actor) => postComment(issueKey, adf, actor));
    } catch (e) {
      comment = { ok: false, error: String(e?.message || e) };
    }

    return {
      ok: true,
      record,
      summary: summaryLine(record),
      transition: {
        attempted: !transition.skipped,
        ok: !!transition.ok,
        status: transition.status || null,
        available: transition.available || [],
        actor: transition.actor || null,
        error: transition.error || null,
      },
      commentPosted: !!comment.ok,
    };
  } catch (e) {
    return toErrorResult(e);
  }
}

export async function loadAllReviews() {
  const out = [];
  let cursor;
  for (let page = 0; page < 100; page++) {
    let q = kvs.query().where('key', WhereConditions.beginsWith(KVS.reviewPrefix)).limit(100);
    if (cursor) q = q.cursor(cursor);
    const { results = [], nextCursor } = await q.getMany();
    for (const r of results) out.push(r.value);
    if (!nextCursor) break;
    cursor = nextCursor;
  }
  return out;
}

export async function getDashboard({ payload }) {
  try {
    const includeSeed = payload?.includeSeed !== false;
    const records = await loadAllReviews();
    return { ok: true, generatedAt: new Date().toISOString(), metrics: computeMetrics(records, { includeSeed }) };
  } catch (e) {
    return toErrorResult(e);
  }
}

/**
 * Read the work item as the signed-in clinician (no app fallback): the "Check these first" history is
 * only served to someone who can see this work item themselves. 401/403 surfaces as FORBIDDEN.
 */
async function fetchIssueAsUser(issueKey) {
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}?fields=labels`);
  if (res.status === 401 || res.status === 403) {
    throw new PanelError('FORBIDDEN', `You do not have permission to view ${issueKey}.`);
  }
  if (res.status === 404) throw new PanelError('NOT_FOUND', `Work item ${issueKey} was not found.`);
  if (!res.ok) throw new PanelError('JIRA_ERROR', `Could not load ${issueKey} (HTTP ${res.status}).`);
  return res.json();
}

/**
 * Per-element review history for the "Check these first" guidance in the panel. Aggregate stats only
 * (app storage), computed over every stored review record except this work item's own.
 */
export async function getElementHistory({ payload, context }) {
  try {
    const issueKey = trustedIssueKey(payload, context);
    if (!context?.accountId) throw new PanelError('NO_USER', 'Sign in to Jira to see review history.');
    const issue = await fetchIssueAsUser(issueKey);
    const records = await loadAllReviews();
    const history = computeElementHistory(records, { excludeIssueId: issue.id, excludeIssueKey: issue.key || issueKey });
    return { ok: true, generatedAt: new Date().toISOString(), thresholds: { ...CHECK_FIRST }, history };
  } catch (e) {
    return toErrorResult(e);
  }
}

// Issue panel resolver (function `review-resolver`): issue-scoped calls only.
const resolver = new Resolver();
resolver.define('getReviewState', getReviewState);
resolver.define('saveReview', saveReview);
resolver.define('getElementHistory', getElementHistory);
export const definitions = resolver.getDefinitions();

// Dashboard resolver (function `dashboard-resolver`): aggregate metrics only, no issue access.
const dashboardResolver = new Resolver();
dashboardResolver.define('getDashboard', getDashboard);
export const dashboardDefinitions = dashboardResolver.getDefinitions();
