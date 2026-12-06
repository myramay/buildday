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
 * @param {{includeSeed?: boolean, recentLimit?: number, hardestLimit?: number}} opts
 */
export function computeMetrics(allRecords, { includeSeed = true, recentLimit = 20, hardestLimit = 5 } = {}) {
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
        pe = { element_id: e.element_id, name: e.name || e.element_id, total: 0, accepted: 0, adjustments: [] };
        perElement.set(e.element_id, pe);
      }
      if (!pe.name && e.name) pe.name = e.name;
      pe.total += 1;
      elementTotal += 1;
      if (e.action === 'accept') {
        pe.accepted += 1;
        elementAccepted += 1;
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
    }))
    .sort((a, b) => a.element_id.localeCompare(b.element_id));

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
    draftRejectionRate: records.length ? rejected.length / records.length : null,
    pctAcceptedUnchanged: elementTotal ? elementAccepted / elementTotal : null,
    elementsReviewed: elementTotal,
    meanAbsAdjustment: mean(absAdjustments),
    meanTotalDelta: mean(totalDeltas),
    avgAssignmentToApprovalMs: mean(turnaround),
    turnaroundSamples: turnaround.length,
    elements,
    hardestElements,
    recent,
  };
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
