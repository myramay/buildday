// Pure intake logic: no Forge APIs, no network. Everything here is unit-tested in
// forge-app/test/intake-logic.test.js.
//
// Most functions take a "case context" object built by case-context.js:
//
//   {
//     caseKey, caseId, caseSummary, caseStatus,
//     caseData,          // value of issue property constellate.case (or null)
//     referralKey,       // linked referral issue key, if any
//     children: {        // sub-tasks found by LABEL (contracts §4), null when missing
//       parentForm | teacherForm | scoreCfig | report:
//         { key, id, summary, status, statusCategory, attachments:[{id, filename, mimeType, created}] }
//     },
//     draft,             // constellate.draftScore on the score item (or null)
//     review,            // KVS review:{scoreIssueId} record (or null)
//     brief,             // constellate.brief on the case (or null)
//   }
//
// Wording rules (CLAUDE.md): synthetic data only; never use the words for a clinical
// determination; always "draft score for clinician review"; the clinician has the final say.

import { CHILD_ITEMS, LABELS, ANNOTATED_PREFIX, MAX_TOTAL, DECISIONS } from '../shared/constants.js';
import { getScale, domainLabel, DEFAULT_SCALE_ID } from './scales.js';
import { CONFLICT_THRESHOLD_DEFAULT, REFERRAL_TYPE_NAME } from './config.js';

// ---------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------

const round2 = (n) => Math.round(n * 100) / 100;
const lower = (s) => String(s || '').trim().toLowerCase();

/** Format a number without trailing ".0" noise: 2 → "2", 1.5 → "1.5", 1.333 → "1.33". */
export function fmt(n) {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return '—';
  return String(round2(Number(n)));
}

/** Percentage 0..1 → "82%". */
export function pct(x) {
  if (x === null || x === undefined || Number.isNaN(Number(x))) return '—';
  return `${Math.round(Number(x) * 100)}%`;
}

/**
 * Flatten an Atlassian Document Format node (or a plain string) into text.
 * Block nodes (paragraph, heading, listItem, ...) end with a newline; hardBreak is a newline.
 */
export function adfToText(node) {
  if (node === null || node === undefined) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(adfToText).join('');
  if (node.type === 'text') return node.text || '';
  if (node.type === 'hardBreak') return '\n';
  const inner = adfToText(node.content || []);
  const blockTypes = ['paragraph', 'heading', 'listItem', 'blockquote', 'codeBlock', 'tableRow', 'panel'];
  return blockTypes.includes(node.type) ? `${inner}\n` : inner;
}

/** Minimal ADF doc from plain text: one paragraph per line (blank lines dropped). */
export function textToAdf(text) {
  const lines = String(text || '').split('\n').filter((l) => l.trim() !== '');
  return {
    type: 'doc',
    version: 1,
    content: lines.map((line) => ({ type: 'paragraph', content: [{ type: 'text', text: line }] })),
  };
}

/**
 * Strip obvious personal contact details from free text and cap its length.
 * The intake form asks for synthetic data only; this is a second line of defence so that an
 * accidental email address or phone number is not copied onto the case or into Confluence.
 */
export function sanitizeFreeText(text, max = 500) {
  let s = String(text || '')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[removed email]')
    .replace(/\+?\d[\d\s().-]{7,}\d/g, '[removed number]')
    .replace(/\s+/g, ' ')
    .trim();
  if (s.length > max) s = `${s.slice(0, max - 1).trimEnd()}…`;
  return s;
}

// ---------------------------------------------------------------------------------------------
// Referral recognition and parsing
// ---------------------------------------------------------------------------------------------

/**
 * Decide whether a newly created issue is an evaluation referral.
 * Any one signal is enough: JSM request type name, issue type name, or the referral label.
 * Issues the app itself creates (cases and their child items) are never referrals.
 */
export function isEvaluationReferral({ issueTypeName, labels = [], requestTypeName } = {}) {
  const lbls = labels.map(lower);
  const own = [LABELS.case, ...CHILD_ITEMS.map((c) => c.label)];
  if (lbls.some((l) => own.includes(l))) return { match: false, reason: 'constellate item' };
  const target = lower(REFERRAL_TYPE_NAME);
  if (requestTypeName && lower(requestTypeName) === target) return { match: true, reason: 'request type' };
  if (issueTypeName && lower(issueTypeName) === target) return { match: true, reason: 'issue type' };
  if (lbls.includes(lower(LABELS.referral))) return { match: true, reason: 'label' };
  return { match: false, reason: 'no referral signal' };
}

/** Normalise a child reference to "SYN-0007" form; returns null if it is not a SYN ref. */
export function normalizeChildRef(raw) {
  const m = String(raw || '').match(/\bSYN[-\s_]?(\d{1,6})\b/i);
  if (!m) return null;
  return `SYN-${m[1].padStart(4, '0')}`;
}

/** Deterministic synthetic ref derived from the referral's numeric issue id (last 4 digits). */
export function syntheticRefFromId(issueId) {
  const digits = String(issueId || '').replace(/\D/g, '') || '0';
  return `SYN-${digits.slice(-4).padStart(4, '0')}`;
}

// Field labels accepted in the referral description ("Label: value", one per line).
const FIELD_PATTERNS = {
  childRef: /^(?:child\s*ref(?:erence)?|child\s*id|ref(?:erence)?|pseudonym)\s*[:=-]\s*(.+)$/i,
  ageYears: /^(?:age(?:\s*\(?years\)?)?|age\s*in\s*years)\s*[:=-]\s*(.+)$/i,
  grade: /^(?:grade|school\s*grade|year\s*group|class)\s*[:=-]\s*(.+)$/i,
  referralReason: /^(?:referral\s*reason|reason(?:\s*for\s*referral)?|concerns?)\s*[:=-]\s*(.+)$/i,
  referralSource: /^(?:referral\s*source|referred\s*by|source)\s*[:=-]\s*(.+)$/i,
};

/**
 * Parse the synthetic fields out of a referral description (plain text).
 * Returns { childRef|null, ageYears|null, grade|null, referralReason|null, referralSource|null }.
 * Unknown lines are ignored; if no "Reason:" line exists the first free-text line is used.
 */
export function parseReferralText(text) {
  const out = { childRef: null, ageYears: null, grade: null, referralReason: null, referralSource: null };
  const lines = String(text || '').split(/\r?\n/).map((l) => l.replace(/^[\s*•-]+/, '').trim()).filter(Boolean);
  const freeText = [];
  for (const line of lines) {
    let matched = false;
    for (const [field, re] of Object.entries(FIELD_PATTERNS)) {
      const m = line.match(re);
      if (!m || out[field] !== null) continue;
      matched = true;
      const value = m[1].trim();
      if (field === 'childRef') out.childRef = normalizeChildRef(value);
      else if (field === 'ageYears') {
        const n = parseInt(value, 10);
        out.ageYears = Number.isFinite(n) && n >= 2 && n <= 21 ? n : null;
      } else if (field === 'grade') out.grade = sanitizeFreeText(value.replace(/^grade\s*/i, ''), 20) || null;
      else out[field] = sanitizeFreeText(value, field === 'referralReason' ? 500 : 80) || null;
      break;
    }
    if (!matched) freeText.push(line);
  }
  // A SYN ref anywhere in the text counts if there was no explicit "Child ref:" line.
  if (!out.childRef) out.childRef = normalizeChildRef(text);
  if (!out.referralReason && freeText.length) {
    const candidate = freeText.find((l) => !normalizeChildRef(l) || l.length > 20);
    if (candidate) out.referralReason = sanitizeFreeText(candidate, 500);
  }
  return out;
}

/** Build the constellate.case issue property (contracts §4) for a new case. */
export function buildCaseProperty(parsed, { fallbackRef, referralSource } = {}) {
  return {
    schema: 1,
    childRef: parsed.childRef || fallbackRef,
    ageYears: parsed.ageYears ?? null,
    grade: parsed.grade ?? null,
    referralReason: parsed.referralReason || 'Not stated on the referral.',
    referralSource: parsed.referralSource || referralSource || 'Evaluation referral',
    parentFormStatus: 'missing',
    teacherFormStatus: 'missing',
    parentRatings: null,
    teacherRatings: null,
    synthetic: true,
  };
}

// ---------------------------------------------------------------------------------------------
// Child items
// ---------------------------------------------------------------------------------------------

/**
 * Map raw Jira sub-tasks (with fields.labels) to { parentForm, teacherForm, scoreCfig, report }
 * using labels only (contracts §4: never by summary). Missing kinds are null.
 */
export function classifyChildren(subtasks = []) {
  const out = {};
  for (const item of CHILD_ITEMS) {
    const found = subtasks.find((s) => (s.fields?.labels || s.labels || []).includes(item.label));
    out[item.kind] = found ? simplifyIssue(found) : null;
  }
  return out;
}

/** Reduce a Jira issue JSON to the small shape the logic needs. */
export function simplifyIssue(issue) {
  const f = issue.fields || {};
  return {
    key: issue.key,
    id: issue.id,
    summary: f.summary ?? issue.summary ?? '',
    status: f.status?.name ?? issue.status ?? null,
    statusCategory: f.status?.statusCategory?.key ?? issue.statusCategory ?? null,
    labels: f.labels ?? issue.labels ?? [],
    attachments: (f.attachment ?? issue.attachments ?? []).map((a) => ({
      id: String(a.id),
      filename: a.filename,
      mimeType: a.mimeType,
      created: a.created,
    })),
  };
}

const isDone = (child) => !!child && lower(child.statusCategory) === 'done';

// ---------------------------------------------------------------------------------------------
// Ratings
// ---------------------------------------------------------------------------------------------

/** Compute domain scores (mean item value per domain, 2 dp) from rating items. */
export function computeDomainScores(items = []) {
  const sums = {};
  for (const it of items) {
    const v = Number(it.value);
    if (!it.domain || !Number.isFinite(v)) continue;
    sums[it.domain] = sums[it.domain] || { total: 0, n: 0 };
    sums[it.domain].total += v;
    sums[it.domain].n += 1;
  }
  const out = {};
  for (const [d, { total, n }] of Object.entries(sums)) out[d] = round2(total / n);
  return out;
}

/** Return ratings with domainScores filled in (computed from items when absent). Null-safe. */
export function normalizeRatings(ratings) {
  if (!ratings || typeof ratings !== 'object') return null;
  const domainScores =
    ratings.domainScores && Object.keys(ratings.domainScores).length
      ? ratings.domainScores
      : computeDomainScores(ratings.items || []);
  return { ...ratings, scale: ratings.scale || DEFAULT_SCALE_ID, domainScores };
}

/**
 * Is an informant form received? Any of: the case property says "received", ratings are
 * present, or the form's child item is in a Done status category.
 */
export function formReceived(ctx, informant) {
  const data = ctx.caseData || {};
  const statusField = informant === 'parent' ? data.parentFormStatus : data.teacherFormStatus;
  const ratings = informant === 'parent' ? data.parentRatings : data.teacherRatings;
  const child = informant === 'parent' ? ctx.children?.parentForm : ctx.children?.teacherForm;
  return statusField === 'received' || !!(ratings && (ratings.items?.length || ratings.domainScores)) || isDone(child);
}

/**
 * Compare parent vs teacher domain scores.
 * A domain is flagged when |parent − teacher| >= threshold (same units as the domain scores;
 * for cbc-demo-1 that is the mean item value on a 0–3 scale).
 */
export function compareInformants(parentRatings, teacherRatings, threshold = CONFLICT_THRESHOLD_DEFAULT) {
  const parent = normalizeRatings(parentRatings);
  const teacher = normalizeRatings(teacherRatings);
  const t = Number.isFinite(Number(threshold)) && Number(threshold) > 0 ? Number(threshold) : CONFLICT_THRESHOLD_DEFAULT;
  if (!parent || !teacher) {
    const missing = [!parent && 'parent', !teacher && 'teacher'].filter(Boolean);
    return {
      available: false,
      threshold: t,
      missing,
      domains: [],
      conflicts: [],
      message: `Cannot compare informants yet: the ${missing.join(' and ')} rating form${missing.length > 1 ? 's are' : ' is'} not in.`,
    };
  }
  const scaleId = parent.scale || teacher.scale || DEFAULT_SCALE_ID;
  const scale = getScale(scaleId);
  const domainIds = scale
    ? scale.domains.map((d) => d.id)
    : [...new Set([...Object.keys(parent.domainScores), ...Object.keys(teacher.domainScores)])];
  const sameScale = (parent.scale || DEFAULT_SCALE_ID) === (teacher.scale || DEFAULT_SCALE_ID);

  const domains = domainIds.map((id) => {
    const p = parent.domainScores[id];
    const tch = teacher.domainScores[id];
    const label = domainLabel(id, scaleId);
    if (p === undefined || tch === undefined) {
      return { domain: id, label, parent: p ?? null, teacher: tch ?? null, difference: null, conflict: false, explanation: `${label}: not rated by both informants.` };
    }
    const difference = round2(Math.abs(p - tch));
    const conflict = difference >= t;
    const higher = p > tch ? 'parent' : tch > p ? 'teacher' : null;
    const explanation = conflict
      ? `${label}: the ${higher} rated more concerns (parent ${fmt(p)} vs teacher ${fmt(tch)}, difference ${fmt(difference)} ≥ threshold ${fmt(t)}). ` +
        `Behaviour can differ between home and school; worth exploring with both informants before testing.`
      : `${label}: parent ${fmt(p)} vs teacher ${fmt(tch)} (difference ${fmt(difference)}, below threshold).`;
    return { domain: id, label, parent: p, teacher: tch, difference, direction: higher, conflict, explanation };
  });
  const conflicts = domains.filter((d) => d.conflict);
  const scaleNote = sameScale ? '' : ' Note: the two forms use different scales, so the comparison is approximate.';
  const message = conflicts.length
    ? `${conflicts.length} domain${conflicts.length > 1 ? 's' : ''} where parent and teacher ratings differ by ${fmt(t)} or more: ${conflicts.map((c) => c.label).join(', ')}. These are prompts for the clinician to explore, not conclusions.${scaleNote}`
    : `Parent and teacher ratings agree within ${fmt(t)} on every domain.${scaleNote}`;
  return { available: true, threshold: t, scale: scaleId, sameScale, domains, conflicts, message };
}

// ---------------------------------------------------------------------------------------------
// Complex-figure scoring stage
// ---------------------------------------------------------------------------------------------

/** Newest drawing on the score item: an image that is not our own annotated output. */
export function findDrawing(attachments = []) {
  const images = attachments.filter(
    (a) => ['image/png', 'image/jpeg'].includes(lower(a.mimeType)) && !String(a.filename || '').startsWith(ANNOTATED_PREFIX),
  );
  images.sort((a, b) => String(b.created || '').localeCompare(String(a.created || '')));
  return images[0] || null;
}

/** Agreement stats from a clinician review record (contracts §5). */
export function agreementFromReview(review) {
  if (!review || !Array.isArray(review.elements)) return null;
  const total = review.elements.length;
  const accepted = review.elements.filter((e) => e.action === 'accept').length;
  const adjusted = review.elements.filter((e) => e.action === 'adjust').length;
  const rejected = review.elements.filter((e) => e.action === 'reject').length;
  return { total, accepted, adjusted, rejected, acceptedRate: total ? accepted / total : null };
}

/**
 * Where the complex-figure item is in the scoring pipeline.
 * stage: 'no-item' | 'awaiting-drawing' | 'awaiting-draft' | 'draft-pending-review'
 *        | 'reviewed' | 'draft-rejected'
 */
export function scoringStage(ctx) {
  const item = ctx.children?.scoreCfig;
  if (!item) return { stage: 'no-item', text: 'No "Score: Complex Figure" item on this case.' };
  const review = ctx.review;
  if (review && review.decision === DECISIONS.rejected) {
    return { stage: 'draft-rejected', text: 'Clinician rejected the draft score; awaiting manual scoring or a re-run of the agent.', review };
  }
  if (review) {
    const agreement = agreementFromReview(review);
    return {
      stage: 'reviewed',
      text: `Clinician-approved score ${fmt(review.finalTotal)} / ${MAX_TOTAL} (${review.decision === DECISIONS.acceptedUnchanged ? 'draft accepted unchanged' : 'accepted with adjustments'}; ${agreement ? `${agreement.accepted}/${agreement.total} elements accepted unchanged` : 'element detail unavailable'}).`,
      review,
      agreement,
    };
  }
  const draft = ctx.draft;
  if (draft?.score) {
    return {
      stage: 'draft-pending-review',
      text: `Draft score ${fmt(draft.score.total_score)} / ${draft.score.max_total ?? MAX_TOTAL} (agent confidence ${pct(draft.score.overall_confidence)}), pending clinician review.`,
      draft,
    };
  }
  const drawing = findDrawing(item.attachments);
  if (drawing) return { stage: 'awaiting-draft', text: `Drawing attached (${drawing.filename}); not yet scored. Assign the item to the Constellate Scoring Agent.`, drawing };
  return { stage: 'awaiting-drawing', text: 'No drawing attached to the complex-figure item yet.' };
}

// ---------------------------------------------------------------------------------------------
// Completeness checklist
// ---------------------------------------------------------------------------------------------

/**
 * Checklist of what a case needs before the evaluation can go ahead.
 * Returns { caseKey, childRef, ready, items:[{id,label,done,detail}], missing:[label], message }.
 */
export function checkCompleteness(ctx) {
  const data = ctx.caseData || {};
  const childRef = data.childRef || '(unknown ref)';
  const stage = scoringStage(ctx);
  const items = [];
  const add = (id, label, done, detail) => items.push({ id, label, done: !!done, detail });

  const referralFields = ['ageYears', 'grade', 'referralReason'].filter((f) => data[f] === null || data[f] === undefined || data[f] === '');
  add('caseRecord', 'Case record (constellate.case)', !!ctx.caseData, ctx.caseData ? `Child ref ${childRef}` : 'Case property missing; recreate the case from the referral.');
  add('referralDetails', 'Referral details (age, grade, reason)', ctx.caseData && referralFields.length === 0,
    referralFields.length ? `Missing: ${referralFields.join(', ')}` : 'Complete');
  for (const kind of ['parentForm', 'teacherForm', 'scoreCfig', 'report']) {
    const label = { parentForm: 'Parent rating scale', teacherForm: 'Teacher rating scale', scoreCfig: 'Complex figure item', report: 'Report item' }[kind];
    if (!ctx.children?.[kind]) add(`${kind}Item`, `${label} work item exists`, false, 'Child item missing (looked up by label).');
  }
  add('parentForm', 'Parent rating form received', formReceived(ctx, 'parent'), formReceived(ctx, 'parent') ? 'Received' : 'Not received yet');
  add('teacherForm', 'Teacher rating form received', formReceived(ctx, 'teacher'), formReceived(ctx, 'teacher') ? 'Received' : 'Not received yet');
  const hasDrawing = !!findDrawing(ctx.children?.scoreCfig?.attachments || []);
  add('drawing', 'Complex figure drawing attached', hasDrawing || ['draft-pending-review', 'reviewed'].includes(stage.stage),
    hasDrawing ? 'Attached' : 'No drawing on the score item');
  add('draftScore', 'Draft score produced by the agent', !!ctx.draft?.score || !!ctx.review,
    ctx.draft?.score ? `Draft ${fmt(ctx.draft.score.total_score)} / ${MAX_TOTAL}` : 'Not drafted yet');
  add('clinicianReview', 'Clinician review recorded', stage.stage === 'reviewed',
    stage.stage === 'reviewed' ? `Final ${fmt(ctx.review.finalTotal)} / ${MAX_TOTAL}` : stage.stage === 'draft-rejected' ? 'Draft rejected; needs manual scoring or re-run' : 'Pending clinician review');
  const report = ctx.children?.report;
  add('report', 'Report complete', isDone(report), report ? `Status: ${report.status || 'unknown'}` : 'No report item');

  const missing = items.filter((i) => !i.done).map((i) => i.label);
  // "Ready for evaluation" = everything except the report (which comes after the evaluation).
  const ready = items.filter((i) => i.id !== 'report').every((i) => i.done);
  const message = missing.length === 0
    ? `Case ${ctx.caseKey} (${childRef}, synthetic) is complete.`
    : `Case ${ctx.caseKey} (${childRef}, synthetic): ${items.length - missing.length}/${items.length} done. Still needed: ${missing.join('; ')}.`;
  return { caseKey: ctx.caseKey, childRef, ready, items, missing, scoringStage: stage.stage, message, synthetic: true };
}

// ---------------------------------------------------------------------------------------------
// Teacher reminder (text only; never sent by the app)
// ---------------------------------------------------------------------------------------------

/**
 * Polite reminder for the teacher rating form. Contains no personal data: the child is referred
 * to only by the pseudonymous ref, and no names, schools or contact details are included.
 */
export function buildTeacherReminder(ctx) {
  const data = ctx.caseData || {};
  const childRef = data.childRef || 'the student';
  const received = formReceived(ctx, 'teacher');
  const scaleName = getScale(data.teacherRatings?.scale || DEFAULT_SCALE_ID)?.name || 'teacher rating form';
  const text = [
    'Subject: Reminder — teacher rating form for evaluation ' + childRef,
    '',
    'Hello,',
    '',
    `Thank you for supporting the upcoming evaluation for student ${childRef}. We have not yet received the teacher rating form (${scaleName}). Your view of how things go at school is an important part of the picture, and the clinician will review it alongside the parent form.`,
    '',
    'The form takes about 10 minutes. If you have already sent it, please disregard this note. If anything is unclear, just reply and we will help.',
    '',
    'With thanks,',
    'The evaluation intake team',
    '',
    '(Synthetic demo record — reference only, no personal details included.)',
  ].join('\n');
  return {
    caseKey: ctx.caseKey,
    childRef,
    needed: !received,
    sent: false,
    text,
    message: received
      ? `The teacher form for ${childRef} is already marked received, so a reminder is probably not needed. Draft text is included anyway; it has NOT been sent.`
      : `Draft reminder for the teacher form for ${childRef}. It has NOT been sent; copy it into your usual channel after review.`,
    synthetic: true,
  };
}

// ---------------------------------------------------------------------------------------------
// Case status summary
// ---------------------------------------------------------------------------------------------

/** Concise status across the case and its child items, including scoring stage and agreement. */
export function summarizeCaseStatus(ctx, { threshold } = {}) {
  const data = ctx.caseData || {};
  const childRef = data.childRef || '(unknown ref)';
  const stage = scoringStage(ctx);
  const conflicts = compareInformants(data.parentRatings, data.teacherRatings, threshold);
  const completeness = checkCompleteness(ctx);
  const childLine = (kind, label) => {
    const c = ctx.children?.[kind];
    return `${label}: ${c ? `${c.key} — ${c.status || 'unknown status'}` : 'missing'}`;
  };
  const lines = [
    `Case ${ctx.caseKey} — ${childRef} (Synthetic)${ctx.caseStatus ? `, status ${ctx.caseStatus}` : ''}.`,
    data.ageYears || data.grade ? `Age ${data.ageYears ?? '?'}, grade ${data.grade ?? '?'}. Referral reason: ${data.referralReason || 'not stated'}.` : null,
    `Forms — parent: ${formReceived(ctx, 'parent') ? 'received' : 'missing'}; teacher: ${formReceived(ctx, 'teacher') ? 'received' : 'missing'}.`,
    childLine('parentForm', 'Parent form item'),
    childLine('teacherForm', 'Teacher form item'),
    `${childLine('scoreCfig', 'Complex figure item')}. ${stage.text}`,
    childLine('report', 'Report item'),
    conflicts.message,
    ctx.brief?.url ? `Pre-assessment brief: ${ctx.brief.url}` : 'Pre-assessment brief: not created yet.',
    completeness.missing.length ? `Next: ${completeness.missing.slice(0, 3).join('; ')}.` : 'All checklist items are done.',
  ].filter(Boolean);
  return {
    caseKey: ctx.caseKey,
    childRef,
    scoringStage: stage.stage,
    agreement: stage.agreement || null,
    conflicts: conflicts.conflicts.map((c) => c.label),
    missing: completeness.missing,
    summary: lines.join('\n'),
    synthetic: true,
  };
}

// ---------------------------------------------------------------------------------------------
// Pseudonymous refs (SYN-0002) → case lookup, and the cross-case list
// ---------------------------------------------------------------------------------------------

const CHILD_REF_RE = /^SYN-\d{4}$/i;

/** True when `raw` is a pseudonymous child ref such as "SYN-0002" (case-insensitive). */
export function isChildRef(raw) {
  return CHILD_REF_RE.test(String(raw || '').trim());
}

/** Jira project keys: uppercase letter followed by uppercase letters, digits or underscores. */
function assertProjectKey(projectKey) {
  if (!/^[A-Z][A-Z0-9_]{0,9}$/.test(String(projectKey || ''))) throw new Error(`Invalid project key ${projectKey}`);
}

/**
 * JQL that finds the case for a child ref. The ref is searched as a phrase in the summary
 * (case summaries are "Evaluation case — SYN-0002 (Synthetic)"); the results are then checked
 * exactly with pickCaseByRef because text search is fuzzy.
 */
export function caseByRefJql(projectKey, ref) {
  assertProjectKey(projectKey);
  const r = String(ref || '').trim().toUpperCase();
  if (!CHILD_REF_RE.test(r)) throw new Error(`Invalid child ref ${ref}`);
  return `project = "${projectKey}" AND labels = "${LABELS.case}" AND summary ~ "\\"${r}\\"" ORDER BY created DESC`;
}

/** JQL for every Constellate case in the project (oldest first, so SYN refs read in order). */
export function listCasesJql(projectKey) {
  assertProjectKey(projectKey);
  return `project = "${projectKey}" AND labels = "${LABELS.case}" ORDER BY created ASC`;
}

/**
 * From JQL search results, pick the case whose constellate.case childRef (or summary) is exactly
 * `ref`. Returns the issue key or null.
 */
export function pickCaseByRef(issues = [], ref, propKey = 'constellate.case') {
  const want = String(ref || '').trim().toUpperCase();
  if (!CHILD_REF_RE.test(want)) return null;
  const byProp = issues.find((i) => String(i.properties?.[propKey]?.childRef || '').toUpperCase() === want);
  if (byProp) return byProp.key;
  const re = new RegExp(`(^|[^A-Z0-9])${want}([^0-9]|$)`, 'i');
  const bySummary = issues.find((i) => re.test(String(i.fields?.summary || '')));
  return bySummary ? bySummary.key : null;
}

/** One row of the cross-case list: stage, forms, informant conflicts and what is missing. */
export function caseListRow(ctx, { threshold } = {}) {
  const data = ctx.caseData || {};
  const stage = scoringStage(ctx);
  const conflicts = compareInformants(data.parentRatings, data.teacherRatings, threshold);
  const completeness = checkCompleteness(ctx);
  return {
    caseKey: ctx.caseKey,
    childRef: data.childRef || null,
    caseStatus: ctx.caseStatus || null,
    forms: {
      parent: formReceived(ctx, 'parent') ? 'received' : 'missing',
      teacher: formReceived(ctx, 'teacher') ? 'received' : 'missing',
    },
    scoringStage: stage.stage,
    scoringText: stage.text,
    conflictsAvailable: conflicts.available,
    informantConflicts: conflicts.available
      ? conflicts.conflicts.map((c) => ({ domain: c.label, parent: c.parent, teacher: c.teacher, difference: c.difference }))
      : [],
    missing: completeness.missing,
    ready: completeness.ready,
    briefUrl: ctx.brief?.url || null,
  };
}

/** Roll caseListRow()s up into a message the agent can relay for cross-case questions. */
export function summarizeCaseList(rows = [], { threshold = CONFLICT_THRESHOLD_DEFAULT, truncated = false, skipped = [] } = {}) {
  const label = (r) => `${r.childRef || '(no ref)'} (${r.caseKey})`;
  const withConflicts = rows.filter((r) => r.informantConflicts.length);
  const missingParent = rows.filter((r) => r.forms.parent === 'missing');
  const missingTeacher = rows.filter((r) => r.forms.teacher === 'missing');
  const readyToScore = rows.filter((r) => r.scoringStage === 'awaiting-draft');
  const pendingReview = rows.filter((r) => r.scoringStage === 'draft-pending-review');
  const lines = [
    `${rows.length} Constellate case${rows.length === 1 ? '' : 's'} (synthetic demo data)${truncated ? '; the list was truncated' : ''}.`,
    withConflicts.length
      ? `Parent–teacher differences of ${fmt(threshold)} or more: ${withConflicts
          .map((r) => `${label(r)}: ${r.informantConflicts.map((c) => c.domain).join(', ')}`)
          .join('; ')}. These are prompts for the clinician to explore, not conclusions.`
      : `No case has parent–teacher differences of ${fmt(threshold)} or more (cases missing a form cannot be compared).`,
    missingParent.length ? `Parent form missing: ${missingParent.map(label).join(', ')}.` : 'Every case has its parent form.',
    missingTeacher.length ? `Teacher form missing: ${missingTeacher.map(label).join(', ')}.` : 'Every case has its teacher form.',
    readyToScore.length ? `Drawing attached, not yet scored: ${readyToScore.map(label).join(', ')}.` : null,
    pendingReview.length ? `Draft scores pending clinician review: ${pendingReview.map(label).join(', ')}.` : null,
    skipped.length ? `Could not read: ${skipped.join(', ')}.` : null,
  ].filter(Boolean);
  return {
    count: rows.length,
    threshold,
    truncated,
    cases: rows,
    casesWithConflicts: withConflicts.map((r) => r.childRef || r.caseKey),
    message: lines.join('\n'),
    synthetic: true,
  };
}
