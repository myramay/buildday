// Shared constants — lead-owned. Mirrors docs/contracts.md §4, §5, §8.
export const PROJECT_KEY_DEFAULT = 'CNST';
export const PROJECT_NAME_DEFAULT = 'Constellate Evaluations (Synthetic)';

export const LABELS = {
  case: 'constellate-case',
  parentForm: 'constellate-parent-form',
  teacherForm: 'constellate-teacher-form',
  scoreCfig: 'constellate-score-cfig',
  scoreRecallImmediate: 'constellate-score-recall-immediate',
  scoreRecallDelayed: 'constellate-score-recall-delayed',
  report: 'constellate-report',
  synthetic: 'synthetic',
  drafted: 'constellate-drafted',
  needsReview: 'constellate-needs-review',
  referral: 'evaluation-referral',
};

export const CHILD_ITEMS = [
  { kind: 'parentForm', label: LABELS.parentForm, summary: (ref) => `Parent rating scale — ${ref}` },
  { kind: 'teacherForm', label: LABELS.teacherForm, summary: (ref) => `Teacher rating scale — ${ref}` },
  { kind: 'scoreCfig', label: LABELS.scoreCfig, summary: (ref) => `Score: Complex Figure — ${ref}` },
  { kind: 'report', label: LABELS.report, summary: (ref) => `Report — ${ref}` },
];

// Recall trials of the same figure: drawn from memory a few minutes after the copy (immediate) and
// again about 20-30 minutes later (delayed). Kept out of CHILD_ITEMS so intake and seed logic that
// expects the four core items is unchanged; they are scored and reviewed like the copy.
export const RECALL_ITEMS = [
  { kind: 'recallImmediate', trial: 'immediate', label: LABELS.scoreRecallImmediate, summary: (ref) => `Score: Immediate Recall — ${ref}` },
  { kind: 'recallDelayed', trial: 'delayed', label: LABELS.scoreRecallDelayed, summary: (ref) => `Score: Delayed Recall — ${ref}` },
];

/** The three administrations of the complex figure, in order. */
export const SCORE_TRIALS = [
  { trial: 'copy', name: 'Copy', label: LABELS.scoreCfig },
  { trial: 'immediate', name: 'Immediate recall', label: LABELS.scoreRecallImmediate },
  { trial: 'delayed', name: 'Delayed recall', label: LABELS.scoreRecallDelayed },
];
export const SCORE_LABELS = SCORE_TRIALS.map((t) => t.label);

export const PROPS = {
  draftScore: 'constellate.draftScore',
  case: 'constellate.case',
};

export const STATUS = {
  needsReview: ['Needs Clinician Review', 'In Review', 'Review'],
  scored: ['Scored', 'Done'],
  inProgress: ['In Progress'],
};

export const KVS = {
  review: (issueId) => `review:${issueId}`,
  reviewPrefix: 'review:',
  projectKey: 'config:projectKey',
  confluenceSpaceKey: 'config:confluenceSpaceKey',
  setup: 'config:setup',
};

export const RUBRIC_VERSION = 'ccf-1.0';
export const SCORE_VALUES = [0, 0.5, 1, 2];
export const MAX_TOTAL = 36;
export const ANNOTATED_PREFIX = 'constellate-annotated-';

export const SYNTHETIC_BANNER =
  'Synthetic data — draft score for clinician review. The clinician makes the final scoring decision.';

export const DECISIONS = {
  acceptedUnchanged: 'accepted_unchanged',
  acceptedWithAdjustments: 'accepted_with_adjustments',
  rejected: 'rejected',
};
