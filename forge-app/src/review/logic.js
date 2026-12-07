// Pure review logic (no Forge imports) — validation, record building, summary text/ADF.
// Contract: docs/contracts.md §4 (constellate.draftScore) and §5 (review records).
import {
  DECISIONS,
  LABELS,
  SCORE_LABELS,
  SCORE_TRIALS,
  MAX_TOTAL,
  RUBRIC_VERSION,
  SCORE_VALUES,
  SYNTHETIC_BANNER,
} from '../shared/constants.js';

export const ACTIONS = ['accept', 'adjust', 'reject'];
export const LOW_CONFIDENCE = 0.6;
const MAX_COMMENT = 500;

export class PanelError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/**
 * The only trusted issue key is the one Forge signs into the invocation context
 * (context.extension.issue.key). A key sent by the client is never used: a page without an
 * issue context (for example the global dashboard page) cannot read or write any work item,
 * and a client value that disagrees with the signed context is refused.
 */
export function trustedIssueKey(payload, context) {
  const fromContext = context?.extension?.issue?.key;
  if (!fromContext || typeof fromContext !== 'string') {
    throw new PanelError('NO_ISSUE', 'Open this panel on a work item to review a draft score.');
  }
  const fromPayload = payload?.issueKey;
  if (fromPayload && fromPayload !== fromContext) {
    throw new PanelError('ISSUE_MISMATCH', 'This panel is not open on the requested work item.');
  }
  return fromContext;
}

export class ReviewValidationError extends Error {
  constructor(message, details = []) {
    super(message);
    this.name = 'ReviewValidationError';
    this.details = details;
  }
}

export const isValidScore = (v) => typeof v === 'number' && SCORE_VALUES.includes(v);

/** Accepts 2, "2", "0.5" → number in SCORE_VALUES, else null. */
export function parseScore(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return isValidScore(n) ? n : null;
}

export function isScoreItem(labels) {
  return Array.isArray(labels) && SCORE_LABELS.some((l) => labels.includes(l));
}

/** Which administration a score item is: 'copy' | 'immediate' | 'delayed' (null if not a score item). */
export function trialOf(labels) {
  if (!Array.isArray(labels)) return null;
  return SCORE_TRIALS.find((t) => labels.includes(t.label))?.trial || null;
}

/**
 * Recall profile for a case from its score items: [{trial, key, total, source}] -> tiles + retention.
 * Final (clinician-reviewed) totals are preferred over agent drafts. Retention is recall / copy. Pure.
 */
export function computeTrialProfile(items) {
  const byTrial = {};
  for (const it of items || []) if (it?.trial && !byTrial[it.trial]) byTrial[it.trial] = it;
  const trials = SCORE_TRIALS.map((t) => {
    const it = byTrial[t.trial] || null;
    return {
      trial: t.trial,
      name: t.name,
      key: it?.key || null,
      total: typeof it?.total === 'number' ? it.total : null,
      source: typeof it?.total === 'number' ? it.source : null,
    };
  });
  const copy = trials[0].total;
  for (const t of trials.slice(1)) {
    t.retention = typeof t.total === 'number' && typeof copy === 'number' && copy > 0 ? t.total / copy : null;
  }
  const scored = trials.filter((t) => typeof t.total === 'number').length;
  return { trials, scored, hasRecallItems: trials.slice(1).some((t) => t.key) };
}

/** Agent elements from a draftScore property value, in rubric order. */
export function draftElements(draft) {
  const list = draft?.score?.per_element;
  return Array.isArray(list) ? list : [];
}

export function sumScores(values) {
  return values.reduce((acc, v) => acc + (typeof v === 'number' ? v : 0), 0);
}

export function agentTotalOf(draft) {
  const t = draft?.score?.total_score;
  return typeof t === 'number' ? t : sumScores(draftElements(draft).map((e) => e.score));
}

function cleanComment(c) {
  if (typeof c !== 'string') return undefined;
  const t = c.trim();
  return t ? t.slice(0, MAX_COMMENT) : undefined;
}

/**
 * Validate clinician input against the draft.
 * input: { elements: [{element_id, action, final_score, comment}], decision?: 'rejected' | other }
 * Returns normalized { rejected, byId: Map(element_id → {action, final_score, comment}), draftComment }.
 * Throws ReviewValidationError.
 */
export function validateReviewInput(draft, input) {
  const agentEls = draftElements(draft);
  if (!agentEls.length) throw new ReviewValidationError('There is no draft score to review on this work item.');
  const rejected = input?.decision === DECISIONS.rejected;
  const given = Array.isArray(input?.elements) ? input.elements : [];
  const known = new Set(agentEls.map((e) => e.element_id));
  const errors = [];
  const byId = new Map();

  for (const el of given) {
    const id = el?.element_id;
    if (!known.has(id)) {
      errors.push(`Unknown element ${String(id)}.`);
      continue;
    }
    if (byId.has(id)) {
      errors.push(`Element ${id} was submitted twice.`);
      continue;
    }
    const action = el.action;
    if (!ACTIONS.includes(action)) {
      if (rejected && (action === undefined || action === null)) continue;
      errors.push(`Element ${id}: action must be accept, adjust or reject.`);
      continue;
    }
    const finalRaw = el.final_score;
    const final = parseScore(finalRaw);
    if ((action === 'adjust' || action === 'reject') && final === null && !rejected) {
      errors.push(`Element ${id}: choose a final score (0, 0.5, 1 or 2).`);
      continue;
    }
    if (finalRaw !== undefined && finalRaw !== null && finalRaw !== '' && final === null) {
      errors.push(`Element ${id}: ${String(finalRaw)} is not a valid score (0, 0.5, 1 or 2).`);
      continue;
    }
    byId.set(id, { action, final_score: final, comment: cleanComment(el.comment) });
  }

  if (!rejected) {
    const missing = agentEls.filter((e) => !byId.has(e.element_id)).map((e) => e.element_id);
    if (missing.length) errors.push(`Decide every element before saving (missing: ${missing.join(', ')}).`);
  }
  if (errors.length) throw new ReviewValidationError(errors[0], errors);
  return { rejected, byId, draftComment: cleanComment(input?.comment) };
}

/**
 * Build the KVS review record (contracts §5).
 * reviewerAccountId must come from the resolver context, never from client input.
 */
export function buildReviewRecord({ draft, input, issue, reviewerAccountId, now = new Date(), previous = null }) {
  if (!reviewerAccountId) throw new ReviewValidationError('Cannot attribute the review: no signed-in user.');
  const { rejected, byId, draftComment } = validateReviewInput(draft, input);
  const agentEls = draftElements(draft);

  const elements = agentEls.map((a) => {
    const d = byId.get(a.element_id);
    const agentScore = typeof a.score === 'number' ? a.score : null;
    let action = d?.action ?? 'reject';
    let final = d?.final_score ?? null;
    if (!rejected) {
      if (action === 'accept') final = agentScore;
      // "Adjust" to the agent's own score is an unchanged acceptance.
      if (action === 'adjust' && final === agentScore) action = 'accept';
    } else if (action === 'accept') {
      final = agentScore;
    }
    const out = {
      element_id: a.element_id,
      name: a.name,
      agent_score: agentScore,
      agent_confidence: typeof a.confidence === 'number' ? a.confidence : null,
      final_score: final,
      action,
    };
    if (d?.comment) out.comment = d.comment;
    // Kept so clinician reviews can retrain the learned scoring layer (scoring-service learned.py).
    if (typeof a.rule_score === 'number') out.rule_score = a.rule_score;
    if (a.measurements && typeof a.measurements === 'object') out.measurements = a.measurements;
    return out;
  });

  let decision;
  if (rejected) decision = DECISIONS.rejected;
  else if (elements.every((e) => e.action === 'accept')) decision = DECISIONS.acceptedUnchanged;
  else decision = DECISIONS.acceptedWithAdjustments;

  const record = {
    schema: 1,
    issueId: String(issue.id),
    issueKey: issue.key,
    caseKey: issue.caseKey ?? null,
    runId: draft.runId ?? null,
    rubricVersion: draft.score?.rubric_version ?? RUBRIC_VERSION,
    source: draft.source === 'seed' ? 'seed' : 'agent',
    assignedAt: draft.assignedAt ?? null,
    draftedAt: draft.draftedAt ?? null,
    reviewedAt: now.toISOString(),
    reviewerAccountId,
    decision,
    elements,
    agentTotal: agentTotalOf(draft),
    finalTotal: rejected ? null : sumScores(elements.map((e) => e.final_score)),
    revision: (previous?.revision ?? 0) + 1,
    synthetic: true,
  };
  if (draftComment) record.comment = draftComment;
  if (draft.score?.model?.id) record.modelId = draft.score.model.id;
  return record;
}

export function countUnchanged(record) {
  return (record?.elements || []).filter((e) => e.action === 'accept').length;
}

export const formatScore = (n) => (typeof n === 'number' ? (Number.isInteger(n) ? String(n) : n.toFixed(1)) : '—');

/** One-line summary used in the Jira comment and the UI. */
export function summaryLine(record) {
  const n = record.elements.length;
  if (record.decision === DECISIONS.rejected) {
    return `Clinician review recorded: draft score rejected (agent total ${formatScore(record.agentTotal)}/${MAX_TOTAL}). The clinician will score this item manually or re-run the agent.`;
  }
  return `Clinician review recorded: ${countUnchanged(record)}/${n} elements accepted unchanged; final total ${formatScore(record.finalTotal)}/${MAX_TOTAL}.`;
}

const txt = (text, marks) => (marks ? { type: 'text', text, marks } : { type: 'text', text });
const para = (...content) => ({ type: 'paragraph', content });

/** ADF comment body posted after a review is saved. */
export function buildSummaryAdf(record, { transitioned = null } = {}) {
  const content = [
    { type: 'panel', attrs: { panelType: 'note' }, content: [para(txt(`🧪 ${SYNTHETIC_BANNER}`))] },
    para(txt(summaryLine(record), [{ type: 'strong' }])),
  ];
  const changed = record.elements.filter((e) => e.action !== 'accept');
  if (changed.length && record.decision !== DECISIONS.rejected) {
    content.push({
      type: 'bulletList',
      content: changed.map((e) => ({
        type: 'listItem',
        content: [
          para(
            txt(
              `${e.element_id} ${e.name}: ${e.action === 'reject' ? 'agent score rejected' : 'adjusted'} ` +
                `${formatScore(e.agent_score)} → ${formatScore(e.final_score)}` +
                (e.comment ? ` — "${e.comment}"` : ''),
            ),
          ),
        ],
      })),
    });
  }
  if (record.comment) content.push(para(txt(`Clinician note: ${record.comment}`)));
  if (transitioned === false && record.decision !== DECISIONS.rejected) {
    content.push(para(txt('No transition to "Scored" was available; the status was left unchanged.', [{ type: 'em' }])));
  }
  content.push(
    para(
      txt(
        `Agent total ${formatScore(record.agentTotal)}/${MAX_TOTAL} · rubric ${record.rubricVersion} · run ${record.runId ?? 'n/a'} · review revision ${record.revision}`,
        [{ type: 'em' }],
      ),
    ),
  );
  return { type: 'doc', version: 1, content };
}
