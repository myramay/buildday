// Pure rendering of the pre-assessment brief. No Forge APIs; unit-tested in
// forge-app/test/intake-brief.test.js.
//
// buildBriefModel(ctx)      -> plain object with every section's data
// renderBriefStorage(model) -> Confluence storage-format XHTML string
// renderBriefAdf(model)     -> ADF document for the Jira-comment fallback
//
// Scores: only CLINICIAN-APPROVED results (KVS review records) are shown as scores. Agent drafts
// are shown separately and always labelled "pending clinician review".

import { MAX_TOTAL, DECISIONS, SYNTHETIC_BANNER } from '../shared/constants.js';
import {
  checkCompleteness,
  compareInformants,
  formReceived,
  scoringStage,
  agreementFromReview,
  fmt,
  pct,
} from '../intake/logic.js';
import { briefTitle } from '../intake/config.js';
import { getScale, DEFAULT_SCALE_ID } from '../intake/scales.js';

export const BRIEF_BANNER =
  'Synthetic data — demo record only. This brief organises intake information and draft scores for clinician review. It is not a clinical determination; the clinician makes every final decision.';

/** Escape text for XHTML (Confluence storage format). */
export function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Gather everything the brief shows. `now` is injectable for tests. */
export function buildBriefModel(ctx, { threshold, now = new Date().toISOString(), siteUrl } = {}) {
  const data = ctx.caseData || {};
  const childRef = data.childRef || 'SYN-????';
  const completeness = checkCompleteness(ctx);
  const conflicts = compareInformants(data.parentRatings, data.teacherRatings, threshold);
  const stage = scoringStage(ctx);
  const review = ctx.review && ctx.review.decision !== DECISIONS.rejected ? ctx.review : null;
  const issueUrl = (key) => (siteUrl && key ? `${siteUrl.replace(/\/$/, '')}/browse/${key}` : null);

  const nextSteps = [];
  if (!formReceived(ctx, 'parent')) nextSteps.push('Collect the parent rating form.');
  if (!formReceived(ctx, 'teacher')) nextSteps.push('Collect the teacher rating form (the Intake Coordinator can draft a reminder).');
  if (conflicts.conflicts.length) nextSteps.push(`Explore informant differences in: ${conflicts.conflicts.map((c) => c.label).join(', ')}.`);
  if (stage.stage === 'awaiting-drawing') nextSteps.push('Attach the complex figure drawing to the score item.');
  if (stage.stage === 'awaiting-draft') nextSteps.push('Assign the complex figure item to the Constellate Scoring Agent for a draft score.');
  if (stage.stage === 'draft-pending-review') nextSteps.push('Clinician to review the draft score (accept, adjust or reject each element) in the Constellate Review panel.');
  if (stage.stage === 'draft-rejected') nextSteps.push('Score the complex figure manually or re-run the Scoring Agent.');
  if (completeness.ready) nextSteps.push('Intake is complete: schedule the evaluation session.');
  const report = ctx.children?.report;
  if (report && report.statusCategory !== 'done') nextSteps.push(`Report item ${report.key} is "${report.status || 'open'}".`);

  return {
    title: briefTitle(childRef),
    childRef,
    caseKey: ctx.caseKey,
    caseUrl: issueUrl(ctx.caseKey),
    referralKey: ctx.referralKey || null,
    generatedAt: now,
    referral: {
      ageYears: data.ageYears ?? null,
      grade: data.grade ?? null,
      reason: data.referralReason || 'Not stated',
      source: data.referralSource || 'Not stated',
    },
    forms: ['parent', 'teacher'].map((informant) => {
      const ratings = informant === 'parent' ? data.parentRatings : data.teacherRatings;
      const child = informant === 'parent' ? ctx.children?.parentForm : ctx.children?.teacherForm;
      return {
        informant,
        received: formReceived(ctx, informant),
        scaleName: ratings ? getScale(ratings.scale || DEFAULT_SCALE_ID)?.name || ratings.scale : null,
        completedAt: ratings?.completedAt || null,
        itemKey: child?.key || null,
      };
    }),
    conflicts,
    approved: review
      ? {
          itemKey: review.issueKey,
          finalTotal: review.finalTotal,
          agentTotal: review.agentTotal,
          decision: review.decision,
          reviewedAt: review.reviewedAt,
          rubricVersion: review.rubricVersion,
          agreement: agreementFromReview(review),
          changedElements: (review.elements || []).filter((e) => e.action !== 'accept'),
        }
      : null,
    rejectedDraft: ctx.review && ctx.review.decision === DECISIONS.rejected ? { itemKey: ctx.review.issueKey, reviewedAt: ctx.review.reviewedAt } : null,
    pendingDraft:
      !ctx.review && ctx.draft?.score
        ? {
            itemKey: ctx.children?.scoreCfig?.key || null,
            total: ctx.draft.score.total_score,
            max: ctx.draft.score.max_total ?? MAX_TOTAL,
            confidence: ctx.draft.score.overall_confidence,
            flags: (ctx.draft.score.flags || []).map((f) => f.message || f.code),
            draftedAt: ctx.draft.draftedAt || null,
          }
        : null,
    scoringStageText: stage.text,
    completeness,
    nextSteps,
  };
}

// ---------------------------------------------------------------------------------------------
// Confluence storage format
// ---------------------------------------------------------------------------------------------

const panel = (type, title, bodyHtml) =>
  `<ac:structured-macro ac:name="${type}" ac:schema-version="1">` +
  (title ? `<ac:parameter ac:name="title">${esc(title)}</ac:parameter>` : '') +
  `<ac:rich-text-body>${bodyHtml}</ac:rich-text-body></ac:structured-macro>`;

const table = (headers, rows) =>
  `<table><tbody><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr>` +
  rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('') +
  '</tbody></table>';

const link = (url, text) => (url ? `<a href="${esc(url)}">${esc(text)}</a>` : esc(text));

/** Render the brief as Confluence storage-format XHTML. */
export function renderBriefStorage(m) {
  const parts = [];
  parts.push(panel('warning', 'Synthetic data', `<p>${esc(BRIEF_BANNER)}</p>`));
  parts.push(
    `<p>Case ${link(m.caseUrl, m.caseKey)} · child ref <strong>${esc(m.childRef)}</strong>` +
      (m.referralKey ? ` · referral ${esc(m.referralKey)}` : '') +
      ` · generated ${esc(m.generatedAt)} by the Constellate Intake Coordinator</p>`,
  );

  parts.push('<h2>Referral summary</h2>');
  parts.push(
    table(['Field', 'Value'], [
      ['Child ref', m.childRef],
      ['Age (years)', m.referral.ageYears ?? 'Not stated'],
      ['Grade', m.referral.grade ?? 'Not stated'],
      ['Reason for referral', m.referral.reason],
      ['Referral source', m.referral.source],
    ]),
  );

  parts.push('<h2>Informant forms</h2>');
  parts.push(
    table(['Informant', 'Status', 'Scale', 'Completed', 'Work item'],
      m.forms.map((f) => [
        f.informant === 'parent' ? 'Parent' : 'Teacher',
        f.received ? 'Received' : 'Missing',
        f.scaleName || '—',
        f.completedAt || '—',
        f.itemKey || '—',
      ])),
  );

  parts.push('<h2>Informant agreement</h2>');
  if (!m.conflicts.available) {
    parts.push(`<p>${esc(m.conflicts.message)}</p>`);
  } else {
    parts.push(`<p>${esc(m.conflicts.message)}</p>`);
    parts.push(
      table(['Domain', 'Parent', 'Teacher', 'Difference', 'Flag'],
        m.conflicts.domains.map((d) => [d.label, fmt(d.parent), fmt(d.teacher), fmt(d.difference), d.conflict ? 'Differs ≥ ' + fmt(m.conflicts.threshold) : '—'])),
    );
    if (m.conflicts.conflicts.length) {
      parts.push(`<ul>${m.conflicts.conflicts.map((c) => `<li>${esc(c.explanation)}</li>`).join('')}</ul>`);
    }
    parts.push('<p><em>Domain scores are the mean item rating (0–3) on the Constellate Behavior Checklist (demo).</em></p>');
  }

  parts.push('<h2>Complex figure — clinician-approved score</h2>');
  if (m.approved) {
    const a = m.approved;
    parts.push(
      `<p>Final score <strong>${esc(fmt(a.finalTotal))} / ${MAX_TOTAL}</strong> approved by the clinician on ${esc(a.reviewedAt || '—')} ` +
        `(${a.decision === DECISIONS.acceptedUnchanged ? 'agent draft accepted unchanged' : 'accepted with adjustments'}; agent draft was ${esc(fmt(a.agentTotal))}). ` +
        `${a.agreement ? `${a.agreement.accepted}/${a.agreement.total} elements accepted unchanged, ${a.agreement.adjusted} adjusted, ${a.agreement.rejected} rejected.` : ''} Rubric ${esc(a.rubricVersion || '')}.</p>`,
    );
    if (a.changedElements.length) {
      parts.push(
        table(['Element', 'Agent draft', 'Clinician final', 'Action', 'Comment'],
          a.changedElements.map((e) => [`${e.element_id} ${e.name || ''}`.trim(), fmt(e.agent_score), fmt(e.final_score), e.action, e.comment || ''])),
      );
    }
  } else if (m.rejectedDraft) {
    parts.push(`<p>The clinician rejected the agent's draft on ${esc(m.rejectedDraft.reviewedAt || '—')}. No approved score yet.</p>`);
  } else {
    parts.push('<p>No clinician-approved score yet.</p>');
  }

  if (m.pendingDraft) {
    const d = m.pendingDraft;
    parts.push(
      panel('note', 'Draft score — pending clinician review',
        `<p>The Constellate Scoring Agent drafted <strong>${esc(fmt(d.total))} / ${esc(d.max)}</strong> (overall confidence ${esc(pct(d.confidence))}) on ${esc(d.draftedAt || '—')}` +
          `${d.itemKey ? ` for ${esc(d.itemKey)}` : ''}. This draft is pending clinician review and is not a final score.</p>` +
          (d.flags.length ? `<ul>${d.flags.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>` : '')),
    );
  } else if (!m.approved) {
    parts.push(`<p><em>${esc(m.scoringStageText)}</em></p>`);
  }

  parts.push('<h2>Intake checklist</h2>');
  parts.push(
    `<ul>${m.completeness.items.map((i) => `<li>${i.done ? '✅' : '⬜'} ${esc(i.label)} — ${esc(i.detail || '')}</li>`).join('')}</ul>`,
  );

  parts.push('<h2>Next steps</h2>');
  parts.push(
    m.nextSteps.length ? `<ol>${m.nextSteps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>` : '<p>No open steps.</p>',
  );
  parts.push(`<p><em>${esc(SYNTHETIC_BANNER)}</em></p>`);
  return parts.join('\n');
}

// ---------------------------------------------------------------------------------------------
// ADF (Jira comment fallback)
// ---------------------------------------------------------------------------------------------

const t = (text, marks) => (marks ? { type: 'text', text: String(text), marks } : { type: 'text', text: String(text) });
const para = (...content) => ({ type: 'paragraph', content: content.filter(Boolean).map((c) => (typeof c === 'string' ? t(c) : c)) });
const heading = (text, level = 3) => ({ type: 'heading', attrs: { level }, content: [t(text)] });
const bullets = (items, ordered = false) => ({
  type: ordered ? 'orderedList' : 'bulletList',
  content: items.map((s) => ({ type: 'listItem', content: [para(s)] })),
});

/** Render the brief as an ADF document (used when Confluence is unavailable). */
export function renderBriefAdf(m, { reason } = {}) {
  const content = [
    { type: 'panel', attrs: { panelType: 'warning' }, content: [para(BRIEF_BANNER)] },
    heading(m.title, 2),
  ];
  if (reason) content.push({ type: 'panel', attrs: { panelType: 'info' }, content: [para(reason)] });
  content.push(heading('Referral summary'));
  content.push(bullets([
    `Child ref: ${m.childRef}`,
    `Age (years): ${m.referral.ageYears ?? 'Not stated'}`,
    `Grade: ${m.referral.grade ?? 'Not stated'}`,
    `Reason for referral: ${m.referral.reason}`,
    `Referral source: ${m.referral.source}`,
  ]));
  content.push(heading('Informant forms'));
  content.push(bullets(m.forms.map((f) => `${f.informant === 'parent' ? 'Parent' : 'Teacher'}: ${f.received ? 'received' : 'missing'}${f.scaleName ? ` (${f.scaleName})` : ''}`)));
  content.push(heading('Informant agreement'));
  content.push(para(m.conflicts.message));
  if (m.conflicts.conflicts.length) content.push(bullets(m.conflicts.conflicts.map((c) => c.explanation)));
  content.push(heading('Complex figure'));
  if (m.approved) {
    content.push(para(t('Clinician-approved: ', [{ type: 'strong' }]), `${fmt(m.approved.finalTotal)} / ${MAX_TOTAL} (agent draft ${fmt(m.approved.agentTotal)}; ${m.approved.agreement ? `${m.approved.agreement.accepted}/${m.approved.agreement.total} elements accepted unchanged` : ''}).`));
  } else if (m.rejectedDraft) {
    content.push(para('The clinician rejected the agent draft. No approved score yet.'));
  } else {
    content.push(para('No clinician-approved score yet.'));
  }
  if (m.pendingDraft) {
    content.push(para(t('Draft score — pending clinician review: ', [{ type: 'strong' }]), `${fmt(m.pendingDraft.total)} / ${m.pendingDraft.max} (confidence ${pct(m.pendingDraft.confidence)}). Not a final score.`));
  } else if (!m.approved) {
    content.push(para(m.scoringStageText));
  }
  content.push(heading('Intake checklist'));
  content.push(bullets(m.completeness.items.map((i) => `${i.done ? '✅' : '⬜'} ${i.label} — ${i.detail || ''}`)));
  content.push(heading('Next steps'));
  content.push(m.nextSteps.length ? bullets(m.nextSteps, true) : para('No open steps.'));
  return { type: 'doc', version: 1, content };
}
