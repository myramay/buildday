// Pure builder for the Teamwork Graph atlassian:document object (no Forge imports; unit-tested).
// Shape follows @forge/teamwork-graph types/objects/document.d.ts + common.d.ts (v5.4.1).

/** Build the atlassian:document object for a brief. Pure; exported for tests. */
export function buildBriefDocument({ caseKey, childRef, title, url, pageId, now = new Date().toISOString() }) {
  return {
    schemaVersion: '1.0',
    id: `constellate-brief-${caseKey}`,
    updateSequenceNumber: Date.parse(now) || Date.now(),
    displayName: title,
    description: `Synthetic pre-assessment brief for ${childRef} (Constellate demo data).`,
    url,
    createdAt: now,
    lastUpdatedAt: now,
    permissions: [{ accessControls: [{ principals: [{ type: 'ATLASSIAN_WORKSPACE' }] }] }],
    associations: {
      lastUpdatedAt: now,
      set: [{ associationType: 'issueIdOrKeys', values: [caseKey] }],
    },
    'atlassian:document': {
      type: { category: 'PAGE', mimeType: 'text/html' },
      // Metadata only: no brief content is sent to Teamwork Graph.
      content: { mimeType: 'text/plain', text: `${title}. Confluence page ${pageId || ''}`.trim() },
      labels: ['constellate', 'synthetic'],
    },
  };
}
