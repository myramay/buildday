// Intake-workstream constants (workstream D).
//
// Shared, cross-workstream constants live in ../shared/constants.js (lead-owned) and are
// imported, never copied. The values below are only used by the intake / brief / graph code.
// Anything here that another workstream needs should be promoted to shared/constants.js
// by the lead (see "Contract changes" in docs/intake.md).

/** Jira issue property keys owned by the intake workstream. */
export const INTAKE_PROPS = {
  // On the *referral* issue: idempotency marker + pointer to the case that was created.
  // Value: { schema:1, status:'processing'|'done'|'error', caseKey?, startedAt, finishedAt?, error? }
  referral: 'constellate.referral',
  // On the *case* issue: where the latest pre-assessment brief lives.
  // Value: { schema:1, kind:'confluence'|'jira-comment', pageId?, url?, title, createdAt, updatedAt }
  brief: 'constellate.brief',
};

/** Forge KVS keys owned by the intake workstream (in addition to shared KVS keys). */
export const INTAKE_KVS = {
  // Short-lived lock so two at-least-once deliveries of the same "issue created" event
  // cannot both create a case. Key: referral-lock:{referralIssueId}
  referralLock: (issueId) => `referral-lock:${issueId}`,
  // Teamwork Graph connection id, stored by onConnectionChange when an admin clicks Connect.
  twgConnection: 'config:twgConnectionId',
  // Optional override of the informant-conflict threshold (number, same units as domain scores).
  conflictThreshold: 'config:conflictThreshold',
};

/** Name of the JSM request type / Jira issue type that marks an evaluation referral. */
export const REFERRAL_TYPE_NAME = 'Evaluation referral';

/** Issue link type used between the referral and the case. "Relates" ships with every Jira site. */
export const LINK_TYPE_NAME = 'Relates';

/** Default Confluence space key (overridden by KVS config:confluenceSpaceKey). */
export const CONFLUENCE_SPACE_DEFAULT = 'CNST';

/** Default difference between parent and teacher domain scores that counts as a conflict. */
export const CONFLICT_THRESHOLD_DEFAULT = 1.0;

/** Case issue summary. Always marked synthetic. */
export const caseSummary = (childRef) => `Evaluation case — ${childRef} (Synthetic)`;

/** Confluence page title for the pre-assessment brief. */
export const briefTitle = (childRef) => `Pre-assessment brief — ${childRef} (Synthetic)`;
