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
  computeTrialProfile,
  draftElements,
  isScoreItem,
  trialOf,
  summaryLine,
} from './logic.js';
import { CHECK_FIRST, computeElementHistory, computeMetrics } from './metrics.js';
import { ANNOTATION, imageSize, renderElementViews } from './highlight.js';
import { learningSummary, loadState, retrain, setMode, syncRemote } from './learning.js';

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

/** Download an attachment's bytes as the app. Never throws. */
async function downloadAttachment(attachment, maxBytes = MAX_IMAGE_BYTES) {
  if (!attachment) return { status: 'missing' };
  if (attachment.size && attachment.size > maxBytes) return { status: 'too_large' };
  try {
    let res = await api.asApp().requestJira(route`/rest/api/3/attachment/content/${attachment.id}?redirect=false`);
    if (!res.ok) res = await api.asApp().requestJira(route`/rest/api/3/attachment/content/${attachment.id}`);
    if (res.status === 404) return { status: 'missing' };
    if (!res.ok) return { status: 'error', message: `HTTP ${res.status}` };
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > maxBytes) return { status: 'too_large' };
    const headerType = res.headers?.get?.('content-type');
    const mime = (attachment.mimeType || headerType || 'image/png').split(';')[0].trim();
    if (!mime.startsWith('image/')) return { status: 'error', message: `Unexpected type ${mime}` };
    return { status: 'ok', buf, mime };
  } catch (e) {
    return { status: 'error', message: String(e?.message || e) };
  }
}

/** Download an attachment and return it as a data: URI (UI Kit <Image> has no auth to fetch Jira media). */
async function loadAnnotatedImage(attachment) {
  if (!attachment) return { status: 'missing' };
  const base = {
    attachmentId: String(attachment.id),
    filename: attachment.filename || null,
    href: `/rest/api/3/attachment/content/${attachment.id}`,
  };
  const got = await downloadAttachment(attachment);
  if (got.status !== 'ok') return { ...base, status: got.status, ...(got.message ? { message: got.message } : {}) };
  return { ...base, status: 'ok', dataUri: `data:${got.mime};base64,${got.buf.toString('base64')}` };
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
 * Recall profile for the case this score item belongs to: copy, immediate and delayed recall totals
 * (clinician final when reviewed, otherwise the agent draft) and retention relative to the copy.
 */
export async function getTrialProfile({ payload, context }) {
  try {
    const issueKey = trustedIssueKey(payload, context);
    const issue = await fetchIssue(issueKey);
    const caseKey = issue.fields?.parent?.key;
    if (!caseKey) return { ok: true, profile: null };
    const jql = `parent = "${caseKey}" ORDER BY created ASC`;
    const res = await api.asApp().requestJira(route`/rest/api/3/search/jql?jql=${jql}&fields=labels,summary&maxResults=20`);
    if (!res.ok) throw new PanelError('JIRA_ERROR', `Could not list the items of ${caseKey} (HTTP ${res.status}).`);
    const subtasks = (await res.json()).issues || [];
    const items = [];
    for (const s of subtasks) {
      const trial = trialOf(s.fields?.labels);
      if (!trial) continue;
      const [draft, review] = await Promise.all([
        getIssueProperty(s.key, PROPS.draftScore, 'app'),
        kvs.get(KVS.review(String(s.id))),
      ]);
      const reviewed = review && review.decision !== DECISIONS.rejected && (!draft?.runId || review.runId === draft.runId);
      const total = reviewed ? review.finalTotal : draft?.score?.total_score;
      items.push({ trial, key: s.key, total: typeof total === 'number' ? total : null, source: reviewed ? 'final' : draft ? 'draft' : null });
    }
    return { ok: true, caseKey, profile: computeTrialProfile(items) };
  } catch (e) {
    return toErrorResult(e);
  }
}

/**
 * "Show on drawing": a close-up and a locator image for one element of the current draft.
 * Read-only, same trust model as getReviewState (signed issue key, reads as app).
 */
export async function getElementView({ payload, context }) {
  try {
    const issueKey = trustedIssueKey(payload, context);
    const elementId = String(payload?.elementId || '');
    if (!/^E\d{2}$/.test(elementId)) throw new PanelError('INVALID', 'Unknown rubric element.');
    const issue = await fetchIssue(issueKey);
    const f = issue.fields || {};
    if (!isScoreItem(f.labels)) throw new PanelError('NOT_SCORE_ITEM', 'This work item is not a complex figure scoring item.');
    const draft = await getIssueProperty(issueKey, PROPS.draftScore, 'app');
    const el = draftElements(draft).find((e) => e.element_id === elementId);
    if (!el) throw new PanelError('NOT_FOUND', `Element ${elementId} is not in the current draft.`);
    if (payload?.runId && draft.runId && payload.runId !== draft.runId) {
      throw new PanelError('STALE_DRAFT', 'The agent posted a newer draft. Reload the panel.');
    }
    const attachments = f.attachment || [];
    const annotated = await downloadAttachment(pickAnnotatedAttachment(draft, attachments));
    if (annotated.status !== 'ok') throw new PanelError('NO_IMAGE', 'The annotated drawing could not be loaded.');

    // The engine shrinks drawings over 900 px; the element boxes need the original size to line up.
    let originalSize = null;
    const reported = draft.score?.image_size;
    if (Array.isArray(reported) && reported.length === 2) {
      originalSize = { width: Number(reported[0]), height: Number(reported[1]) };
    } else {
      const size = imageSize(annotated.buf);
      const drawingSide = size ? Math.max(size.width - ANNOTATION.legend, size.height - ANNOTATION.banner) : 0;
      if (drawingSide >= ANNOTATION.maxSide && draft.sourceAttachmentId) {
        const src = attachments.find((a) => String(a.id) === String(draft.sourceAttachmentId))
          || { id: draft.sourceAttachmentId };
        const got = await downloadAttachment(src, 25 * 1024 * 1024);
        if (got.status === 'ok') originalSize = imageSize(got.buf);
      }
    }
    const views = renderElementViews(annotated.buf, el.bbox, originalSize);
    return { ok: true, elementId, runId: draft.runId || null, ...views };
  } catch (e) {
    if (!(e instanceof PanelError) && /no location/.test(String(e?.message))) {
      return { ok: false, error: { code: 'NO_LOCATION', message: e.message } };
    }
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

    // Learn from this review (best effort, time-boxed: the review itself is already saved).
    let learning = null;
    if (record.decision !== DECISIONS.rejected) {
      try {
        const res = await retrain(await loadAllReviews(), { timeoutMs: 8000 });
        const acc = res.report?.heldout_agreement || {};
        learning = {
          ok: true,
          skipped: !!res.skipped,
          activated: !!res.activated,
          reviews: res.report?.reviews ?? 0,
          rules: acc.rules ?? null,
          retrained: acc.retrained ?? null,
          reason: res.reason || res.report?.reason || '',
        };
      } catch (e) {
        console.warn('retrain after review failed', e?.message || e);
        learning = { ok: false, reason: 'The agent could not learn from this review right now; it will next time.' };
      }
    }

    return {
      learning,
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

/** Learning tab: current model, history, and a re-sync of the scoring service with Forge's record. */
export async function getLearning() {
  try {
    const [state, records] = await Promise.all([loadState(), loadAllReviews()]);
    let remote = null;
    try {
      const s = await syncRemote(state);
      remote = { ok: true, synced: s.synced, active: s.remote?.active || null, mode: s.remote?.mode || null };
    } catch (e) {
      remote = { ok: false, error: String(e?.message || e) };
    }
    return { ok: true, generatedAt: new Date().toISOString(), learning: learningSummary(state, records, remote) };
  } catch (e) {
    return toErrorResult(e);
  }
}

export async function retrainModel() {
  try {
    const records = await loadAllReviews();
    const res = await retrain(records);
    return {
      ok: true,
      activated: !!res.activated,
      skipped: !!res.skipped,
      reason: res.reason || res.report?.reason || '',
      learning: learningSummary(res.state, records, { ok: true, active: res.active?.active || res.active || null }),
    };
  } catch (e) {
    if (e instanceof PanelError) return toErrorResult(e);
    return { ok: false, error: { code: 'LEARNING', message: String(e?.message || e) } };
  }
}

export async function setScoringMode({ payload }) {
  try {
    const { state } = await setMode(payload?.mode);
    return { ok: true, learning: learningSummary(state, await loadAllReviews(), null) };
  } catch (e) {
    return { ok: false, error: { code: 'LEARNING', message: String(e?.message || e) } };
  }
}

// Issue panel resolver (function `review-resolver`): issue-scoped calls only.
const resolver = new Resolver();
resolver.define('getReviewState', getReviewState);
resolver.define('saveReview', saveReview);
resolver.define('getElementHistory', getElementHistory);
resolver.define('getElementView', getElementView);
resolver.define('getTrialProfile', getTrialProfile);
export const definitions = resolver.getDefinitions();

// Dashboard resolver (function `dashboard-resolver`): aggregate metrics only, no issue access.
const dashboardResolver = new Resolver();
dashboardResolver.define('getDashboard', getDashboard);
dashboardResolver.define('getLearning', getLearning);
dashboardResolver.define('retrainModel', retrainModel);
dashboardResolver.define('setScoringMode', setScoringMode);
export const dashboardDefinitions = dashboardResolver.getDefinitions();
