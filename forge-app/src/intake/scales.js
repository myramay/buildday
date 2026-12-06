// Rating-scale registry (see docs/rating-scales.md).
//
// Constellate does not ship any copyrighted rating scale. The demo uses our own generic
// checklist, the "Constellate Behavior Checklist (demo)" (scale id "cbc-demo-1"). The wording
// below is our own plain-language wording, written for this demo.
//
// The scale is configurable: add another entry to SCALES (same shape) and reference its id in
// the ratings object's `scale` field. Code that reads ratings never hard-codes domains; it reads
// them from the scale definition, or (for an unknown scale) from the ratings' own domainScores.

/** Response options shared by every item on cbc-demo-1. */
export const CBC_DEMO_OPTIONS = [
  { value: 0, label: 'Never or rarely' },
  { value: 1, label: 'Sometimes' },
  { value: 2, label: 'Often' },
  { value: 3, label: 'Very often' },
];

export const CBC_DEMO_1 = {
  id: 'cbc-demo-1',
  name: 'Constellate Behavior Checklist (demo)',
  version: '1',
  informants: ['parent', 'teacher'],
  minValue: 0,
  maxValue: 3,
  options: CBC_DEMO_OPTIONS,
  // How a domain score is computed from its items: the mean item value (0–3), so domains with
  // different item counts are comparable and parent/teacher scores share the same units.
  domainScoring: 'mean',
  domains: [
    { id: 'attention', label: 'Attention' },
    { id: 'hyperactivity', label: 'Activity level' },
    { id: 'mood', label: 'Mood' },
    { id: 'social', label: 'Social' },
    { id: 'learning', label: 'Learning' },
  ],
  items: [
    { id: 'A1', domain: 'attention', text: 'Loses track of a task before it is finished.' },
    { id: 'A2', domain: 'attention', text: 'Needs reminders to start or return to work.' },
    { id: 'A3', domain: 'attention', text: 'Misses details in instructions.' },
    { id: 'A4', domain: 'attention', text: 'Is drawn away by sounds or movement nearby.' },
    { id: 'H1', domain: 'hyperactivity', text: 'Finds it hard to stay seated when expected to.' },
    { id: 'H2', domain: 'hyperactivity', text: 'Moves or fidgets more than peers.' },
    { id: 'H3', domain: 'hyperactivity', text: 'Answers before a question is finished.' },
    { id: 'H4', domain: 'hyperactivity', text: 'Finds waiting for a turn difficult.' },
    { id: 'M1', domain: 'mood', text: 'Seems worried or tense.' },
    { id: 'M2', domain: 'mood', text: 'Gets upset quickly when plans change.' },
    { id: 'M3', domain: 'mood', text: 'Seems sad or low in energy.' },
    { id: 'M4', domain: 'mood', text: 'Takes a long time to calm down.' },
    { id: 'S1', domain: 'social', text: 'Finds it hard to join in with others.' },
    { id: 'S2', domain: 'social', text: 'Has trouble taking turns in conversation.' },
    { id: 'S3', domain: 'social', text: 'Prefers to play or work alone.' },
    { id: 'S4', domain: 'social', text: 'Misreads how others are feeling.' },
    { id: 'L1', domain: 'learning', text: 'Finds reading tasks effortful.' },
    { id: 'L2', domain: 'learning', text: 'Finds written work effortful.' },
    { id: 'L3', domain: 'learning', text: 'Needs extra time to learn new steps.' },
    { id: 'L4', domain: 'learning', text: 'Forgets recently learned material.' },
  ],
};

export const SCALES = { [CBC_DEMO_1.id]: CBC_DEMO_1 };
export const DEFAULT_SCALE_ID = CBC_DEMO_1.id;

/** Look up a scale definition. Returns null for an unknown id (callers then degrade gracefully). */
export function getScale(scaleId) {
  return SCALES[scaleId] || null;
}

/** Human label for a domain id, falling back to a title-cased id for unknown scales. */
export function domainLabel(domainId, scaleId = DEFAULT_SCALE_ID) {
  const scale = getScale(scaleId);
  const found = scale?.domains.find((d) => d.id === domainId);
  if (found) return found.label;
  const s = String(domainId || '');
  return s.charAt(0).toUpperCase() + s.slice(1);
}
