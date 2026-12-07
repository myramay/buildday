// Unit tests for the pre-assessment brief renderer and the Teamwork Graph document builder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBriefModel, renderBriefStorage, renderBriefAdf, esc } from '../src/brief/render.js';
import { buildBriefDocument } from '../src/graph/document.js';
import { classifyChildren } from '../src/intake/logic.js';
import { CBC_DEMO_1 } from '../src/intake/scales.js';

const ratings = (informant, perDomain) => ({
  scale: 'cbc-demo-1', informant, completedAt: '2026-12-01',
  items: CBC_DEMO_1.items.map((it) => ({ ...it, value: perDomain[it.domain] })),
});
const sub = (key, label, cat = 'new') => ({ key, id: key.replace(/\D/g, ''), fields: { labels: [label], status: { name: cat === 'done' ? 'Done' : 'To Do', statusCategory: { key: cat } }, attachment: [] } });
const ctx = (over = {}) => ({
  caseKey: 'CNST-10',
  caseData: {
    schema: 1, childRef: 'SYN-0007', ageYears: 9, grade: '4', referralReason: 'Focus <b>& follow-through</b>',
    referralSource: 'JSM portal', parentFormStatus: 'received', teacherFormStatus: 'received',
    parentRatings: ratings('parent', { attention: 3, hyperactivity: 2, mood: 1, social: 1, learning: 2 }),
    teacherRatings: ratings('teacher', { attention: 1, hyperactivity: 2, mood: 1, social: 1, learning: 2 }),
    synthetic: true,
  },
  referralKey: 'REF-3',
  children: classifyChildren([sub('CNST-11', 'constellate-parent-form'), sub('CNST-12', 'constellate-teacher-form'), sub('CNST-13', 'constellate-score-cfig'), sub('CNST-14', 'constellate-report')]),
  draft: { draftedAt: '2026-12-03', score: { total_score: 31.5, max_total: 36, overall_confidence: 0.82, flags: [{ code: 'LOW_CONTRAST', message: 'Faint drawing; scores may be less reliable.' }] } },
  review: null,
  brief: null,
  ...over,
});
const review = {
  issueKey: 'CNST-13', decision: 'accepted_with_adjustments', reviewedAt: '2026-12-04', rubricVersion: 'ccf-1.0', agentTotal: 31.5, finalTotal: 30,
  elements: [
    { element_id: 'E01', name: 'Base rectangle', agent_score: 2, final_score: 2, action: 'accept' },
    { element_id: 'E05', name: 'Roof triangle', agent_score: 2, final_score: 0.5, action: 'adjust', comment: 'Misplaced' },
  ],
};
const NOW = '2026-12-05T09:00:00Z';

test('esc escapes XML special characters', () => {
  assert.equal(esc(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
});

test('model: title, conflicts and pending draft', () => {
  const m = buildBriefModel(ctx(), { now: NOW, siteUrl: 'https://example.atlassian.net/' });
  assert.equal(m.title, 'Pre-assessment brief — SYN-0007 (Synthetic)');
  assert.equal(m.caseUrl, 'https://example.atlassian.net/browse/CNST-10');
  assert.equal(m.conflicts.conflicts.length, 1);
  assert.equal(m.approved, null);
  assert.equal(m.pendingDraft.total, 31.5);
  assert.ok(m.nextSteps.some((s) => /Clinician to review the draft/.test(s)));
});

test('model: approved score comes only from the review record', () => {
  const m = buildBriefModel(ctx({ review }), { now: NOW });
  assert.equal(m.approved.finalTotal, 30);
  assert.equal(m.pendingDraft, null, 'draft is not shown as pending once reviewed');
  assert.equal(m.approved.changedElements.length, 1);
});

test('model: rejected draft is not an approved score', () => {
  const m = buildBriefModel(ctx({ review: { ...review, decision: 'rejected' } }), { now: NOW });
  assert.equal(m.approved, null);
  assert.ok(m.rejectedDraft);
});

test('storage render: banner, sections, escaping, wording', () => {
  const html = renderBriefStorage(buildBriefModel(ctx(), { now: NOW }));
  assert.match(html, /ac:name="warning"/);
  assert.match(html, /Synthetic data/);
  for (const h of ['Referral summary', 'Informant forms', 'Informant agreement', 'Complex figure — clinician-approved score', 'Next steps']) {
    assert.ok(html.includes(`<h2>${h}</h2>`), h);
  }
  assert.match(html, /Draft score — pending clinician review/);
  assert.match(html, /No clinician-approved score yet/);
  assert.ok(html.includes('Focus &lt;b&gt;&amp; follow-through&lt;/b&gt;'), 'user text is escaped');
  assert.doesNotMatch(html, /diagnos/i);
});

test('storage render: approved table lists changed elements', () => {
  const html = renderBriefStorage(buildBriefModel(ctx({ review }), { now: NOW }));
  assert.match(html, /Final score <strong>30 \/ 36<\/strong>/);
  assert.match(html, /E05 Roof triangle/);
  assert.doesNotMatch(html, /pending clinician review<\/ac:parameter>/);
});

test('ADF render: valid doc with fallback reason', () => {
  const doc = renderBriefAdf(buildBriefModel(ctx(), { now: NOW }), { reason: 'Confluence is not connected' });
  assert.equal(doc.type, 'doc');
  assert.equal(doc.version, 1);
  assert.equal(doc.content[0].type, 'panel');
  const text = JSON.stringify(doc);
  assert.match(text, /Confluence is not connected/);
  assert.match(text, /pending clinician review/);
  assert.doesNotMatch(text, /diagnos/i);
  // every text node must be a non-empty string (Jira rejects empty text nodes)
  const walk = (n) => { if (n.type === 'text') assert.ok(n.text.length > 0); (n.content || []).forEach(walk); };
  walk(doc);
});

test('Teamwork Graph document: associated with the case, metadata only', () => {
  const d = buildBriefDocument({ caseKey: 'CNST-10', childRef: 'SYN-0007', title: 'Pre-assessment brief — SYN-0007 (Synthetic)', url: 'https://x/wiki/p/1', pageId: '1', now: NOW });
  assert.equal(d.schemaVersion, '1.0');
  assert.deepEqual(d.associations.set, [{ associationType: 'issueIdOrKeys', values: ['CNST-10'] }]);
  assert.equal(d.associations.lastUpdatedAt, NOW);
  assert.equal(d.permissions[0].accessControls[0].principals[0].type, 'ATLASSIAN_WORKSPACE');
  assert.equal(d['atlassian:document'].type.category, 'PAGE');
  assert.equal(d.updateSequenceNumber, Date.parse(NOW));
  assert.doesNotMatch(JSON.stringify(d), /ratings|score/i);
});
