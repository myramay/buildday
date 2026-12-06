// Pure agreement-dashboard aggregation (no Forge imports). Contract: docs/contracts.md §5 "Dashboard metrics".
//
// Definitions (documented in docs/review-ui.md):
// - Element-level stats (% accepted unchanged, mean |adjustment|) use only records whose draft was NOT
//   rejected; a rejected draft has no per-element final scores. Rejections are reported separately
//   as the draft-rejection rate.
// - "Accepted unchanged" = element action "accept". (The record builder normalizes an "adjust" to the
//   agent's own score into "accept".)

const DECISION_REJECTED = 'rejected';

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const toMs = (iso) => {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
};

export function isValidRecord(r) {
  return !!r && typeof r === 'object' && r.schema === 1 && typeof r.issueKey === 'string' && Array.isArray(r.elements);
}

/**
 * @param {object[]} allRecords review records (contracts §5)
 * @param {{includeSeed?: boolean, recentLimit?: number, hardestLimit?: number, adjustedMostLimit?: number}} opts
 */
export function computeMetrics(allRecords, { includeSeed = true, recentLimit = 20, hardestLimit = 5, adjustedMostLimit = 10 } = {}) {
  const valid = (allRecords || []).filter(isValidRecord);
  const seedCount = valid.filter((r) => r.source === 'seed').length;
  const agentCount = valid.length - seedCount;
  const records = includeSeed ? valid : valid.filter((r) => r.source !== 'seed');

  const rejected = records.filter((r) => r.decision === DECISION_REJECTED);
  const reviewed = records.filter((r) => r.decision !== DECISION_REJECTED);

  const perElement = new Map();
  let elementTotal = 0;
  let elementAccepted = 0;
  const absAdjustments = [];

  for (const r of reviewed) {
    for (const e of r.elements) {
      if (!e || !e.element_id) continue;
      let pe = perElement.get(e.element_id);
      if (!pe) {
        pe = { element_id: e.element_id, name: e.name || e.element_id, total: 0, accepted: 0, adjusted: 0, rejected: 0, adjustments: [] };
        perElement.set(e.element_id, pe);
      }
      if (!pe.name && e.name) pe.name = e.name;
      pe.total += 1;
      elementTotal += 1;
      if (e.action === 'accept') {
        pe.accepted += 1;
        elementAccepted += 1;
      } else if (e.action === 'adjust') {
        pe.adjusted += 1;
      } else if (e.action === 'reject') {
        pe.rejected += 1;
      }
      if (isNum(e.final_score) && isNum(e.agent_score)) {
        const d = Math.abs(e.final_score - e.agent_score);
        pe.adjustments.push(d);
        absAdjustments.push(d);
      }
    }
  }

  const elements = [...perElement.values()]
    .map((pe) => ({
      element_id: pe.element_id,
      name: pe.name,
      reviewed: pe.total,
      acceptedUnchanged: pe.accepted,
      pctAcceptedUnchanged: pe.total ? pe.accepted / pe.total : null,
      meanAbsAdjustment: mean(pe.adjustments),
      adjusted: pe.adjusted,
      rejected: pe.rejected,
      changed: pe.adjusted + pe.rejected,
      pctChanged: pe.total ? (pe.adjusted + pe.rejected) / pe.total : null,
      checkFirst: isHistoryCheckFirst(pe.total, pe.total ? (pe.adjusted + pe.rejected) / pe.total : null),
    }))
    .sort((a, b) => a.element_id.localeCompare(b.element_id));

  // "Elements clinicians adjust most": highest adjust-or-reject share first (same data as the panel's
  // "Check these first" history; `checkFirst` marks elements that meet that threshold).
  const adjustedMost = elements
    .filter((e) => e.reviewed > 0 && e.changed > 0)
    .sort(
      (a, b) =>
        b.pctChanged - a.pctChanged ||
        b.reviewed - a.reviewed ||
        (b.meanAbsAdjustment ?? 0) - (a.meanAbsAdjustment ?? 0) ||
        a.element_id.localeCompare(b.element_id),
    )
    .slice(0, adjustedMostLimit);

  const hardestElements = elements
    .filter((e) => e.reviewed > 0 && e.pctAcceptedUnchanged < 1)
    .sort(
      (a, b) =>
        a.pctAcceptedUnchanged - b.pctAcceptedUnchanged ||
        (b.meanAbsAdjustment ?? 0) - (a.meanAbsAdjustment ?? 0) ||
        a.element_id.localeCompare(b.element_id),
    )
    .slice(0, hardestLimit);

  const totalDeltas = reviewed.filter((r) => isNum(r.finalTotal) && isNum(r.agentTotal)).map((r) => r.finalTotal - r.agentTotal);

  const turnaround = records
    .map((r) => {
      const a = toMs(r.assignedAt);
      const b = toMs(r.reviewedAt);
      return a !== null && b !== null && b >= a ? b - a : null;
    })
    .filter((x) => x !== null);

  const recent = [...records]
    .sort((a, b) => (toMs(b.reviewedAt) ?? 0) - (toMs(a.reviewedAt) ?? 0))
    .slice(0, recentLimit)
    .map((r) => ({
      issueKey: r.issueKey,
      caseKey: r.caseKey ?? null,
      reviewedAt: r.reviewedAt ?? null,
      reviewerAccountId: r.reviewerAccountId ?? null,
      decision: r.decision,
      source: r.source === 'seed' ? 'seed' : 'agent',
      agentTotal: isNum(r.agentTotal) ? r.agentTotal : null,
      finalTotal: isNum(r.finalTotal) ? r.finalTotal : null,
      elementsTotal: r.elements.length,
      elementsUnchanged: r.decision === DECISION_REJECTED ? null : r.elements.filter((e) => e?.action === 'accept').length,
      revision: r.revision ?? 1,
    }));

  return {
    includeSeed,
    itemsScored: records.length,
    seedCount,
    agentCount,
    reviewedCount: reviewed.length,
    rejectedCount: rejected.length,
    decisionCounts: {
      accepted_unchanged: records.filter((r) => r.decision === 'accepted_unchanged').length,
      accepted_with_adjustments: records.filter((r) => r.decision === 'accepted_with_adjustments').length,
      rejected: rejected.length,
    },
    draftRejectionRate: records.length ? rejected.length / records.length : null,
    pctAcceptedUnchanged: elementTotal ? elementAccepted / elementTotal : null,
    elementsReviewed: elementTotal,
    meanAbsAdjustment: mean(absAdjustments),
    meanTotalDelta: mean(totalDeltas),
    avgAssignmentToApprovalMs: mean(turnaround),
    turnaroundSamples: turnaround.length,
    elements,
    hardestElements,
    adjustedMost,
    recent,
  };
}

// ---- "Check these first" (issue panel guidance; pure) ----
// Guidance only: it never changes scores, defaults or the save flow.

export const CHECK_FIRST = Object.freeze({
  minReviews: 3, // history is only trusted with at least this many past reviews of the element
  minChangedRate: 0.25, // share of past reviews where the clinician adjusted or rejected the element
  lowConfidence: 0.7, // agent confidence below this is always worth a look
});

/** True when an element's review history says clinicians often change the agent's score. */
export function isHistoryCheckFirst(reviewed, changedRate, t = CHECK_FIRST) {
  return isNum(reviewed) && isNum(changedRate) && reviewed >= t.minReviews && changedRate >= t.minChangedRate;
}

/**
 * Per-element review history from stored review records, excluding the current work item's own record.
 * Reuses computeMetrics (all valid records, seed included; rejected drafts excluded as in the dashboard).
 * @param {object[]} allRecords
 * @param {{excludeIssueId?: string|number, excludeIssueKey?: string}} exclude
 * @returns {{reviews: number, elements: Object<string, {element_id, name, reviewed, adjusted, rejected, changed, changedRate}>}}
 */
export function computeElementHistory(allRecords, { excludeIssueId, excludeIssueKey } = {}) {
  const id = excludeIssueId === undefined || excludeIssueId === null ? null : String(excludeIssueId);
  const others = (allRecords || []).filter(
    (r) => isValidRecord(r) && !(id !== null && String(r.issueId) === id) && !(excludeIssueKey && r.issueKey === excludeIssueKey),
  );
  const m = computeMetrics(others, { includeSeed: true, recentLimit: 0, hardestLimit: 0, adjustedMostLimit: 0 });
  const elements = {};
  for (const e of m.elements) {
    elements[e.element_id] = {
      element_id: e.element_id,
      name: e.name,
      reviewed: e.reviewed,
      adjusted: e.adjusted,
      rejected: e.rejected,
      changed: e.changed,
      changedRate: e.pctChanged,
    };
  }
  return { reviews: m.reviewedCount, elements };
}

const plural = (n, one, many = `${one}s`) => (n === 1 ? one : many);

/**
 * Pick the draft elements a clinician should look at first.
 * An element qualifies when its history has n ≥ minReviews and an adjust/reject rate ≥ minChangedRate,
 * or when the agent's confidence is below lowConfidence. Without usable history only confidence counts.
 * @param {{element_id: string, name?: string, confidence?: number}[]} draftElements draft `score.per_element`
 * @param {{elements?: object}|null} history computeElementHistory output, or null when unavailable
 * @returns {{element_id, name, reasons: {kind: 'history'|'confidence', text: string}[], changedRate: number|null, confidence: number|null}[]}
 */
export function selectCheckFirst(draftElements, history, t = CHECK_FIRST) {
  const out = [];
  (draftElements || []).forEach((e, index) => {
    if (!e || !e.element_id) return;
    const reasons = [];
    const h = history?.elements?.[e.element_id];
    let changedRate = null;
    if (h && isHistoryCheckFirst(h.reviewed, h.changedRate, t)) {
      changedRate = h.changedRate;
      const verb = h.rejected ? 'adjusted or rejected' : 'adjusted';
      reasons.push({
        kind: 'history',
        text: `Clinicians ${verb} this in ${h.changed} of ${h.reviewed} past ${plural(h.reviewed, 'review')}`,
      });
    }
    const confidence = isNum(e.confidence) ? e.confidence : null;
    if (confidence !== null && confidence < t.lowConfidence) {
      reasons.push({ kind: 'confidence', text: `Low agent confidence (${Math.round(confidence * 100)}%)` });
    }
    if (reasons.length) out.push({ element_id: e.element_id, name: e.name || e.element_id, reasons, changedRate, confidence, index });
  });
  return out
    .sort(
      (a, b) =>
        b.reasons.length - a.reasons.length ||
        (b.changedRate ?? -1) - (a.changedRate ?? -1) ||
        (a.confidence ?? 2) - (b.confidence ?? 2) ||
        a.index - b.index,
    )
    .map(({ index, ...rest }) => rest);
}

// ---- formatting helpers (shared by the dashboard UI; pure) ----

export function formatPct(x, digits = 0) {
  return isNum(x) ? `${(x * 100).toFixed(digits)}%` : '—';
}

export function formatSigned(x, digits = 1) {
  if (!isNum(x)) return '—';
  if (Math.abs(x) < 0.5 * 10 ** -digits) return (0).toFixed(digits);
  const v = x.toFixed(digits);
  return x > 0 ? `+${v}` : v;
}

export function formatNumber(x, digits = 2) {
  return isNum(x) ? x.toFixed(digits) : '—';
}

export function formatDuration(ms) {
  if (!isNum(ms)) return '—';
  const min = ms / 60000;
  if (min < 1) return '< 1 min';
  if (min < 60) return `${Math.round(min)} min`;
  const h = min / 60;
  if (h < 48) return `${h.toFixed(1)} h`;
  return `${(h / 24).toFixed(1)} days`;
}
