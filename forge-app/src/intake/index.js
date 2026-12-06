// Workstream D (intake) handler exports. The lead re-exports these from src/index.js:
//
//   export * from './intake';
//
// Manifest function key  → handler
//   referral-handler     → index.referralHandler
//   intake-completeness  → index.checkCaseCompleteness
//   intake-conflicts     → index.flagInformantConflicts
//   intake-reminder      → index.draftTeacherReminder
//   intake-summary       → index.summarizeCase
//   intake-brief         → index.generatePreassessmentBrief
//   intake-list-cases    → index.listCases
//   graph-connection     → index.onGraphConnectionChange
//
// createCaseFromReferral is a library export (for workstream E's seed), not a manifest handler.

export { referralHandler, createCaseFromReferral } from './referral.js';
export {
  checkCaseCompleteness,
  flagInformantConflicts,
  draftTeacherReminder,
  summarizeCase,
  generatePreassessmentBrief,
  listCases,
} from './actions.js';
export { onConnectionChange as onGraphConnectionChange } from '../graph/connector.js';
