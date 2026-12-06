"""Shared constants mirroring docs/contracts.md (lead-owned)."""
RUBRIC_VERSION = "ccf-1.0"
SCORE_VALUES = (0, 0.5, 1, 2)
MAX_TOTAL = 36
ANNOTATED_PREFIX = "constellate-annotated-"
PROP_DRAFT_SCORE = "constellate.draftScore"
LABEL_DRAFTED = "constellate-drafted"
LABEL_NEEDS_REVIEW = "constellate-needs-review"
STATUS_NEEDS_REVIEW = ["Needs Clinician Review", "In Review", "Review"]
FIELD_DRAFT_SCORE = "Constellate Draft Score"
FIELD_CONFIDENCE = "Constellate Agent Confidence"
SYNTHETIC_NOTICE = "Draft score for clinician review. Not a clinical determination."
SYNTHETIC_BANNER = (
    "🧪 Synthetic data — Draft score for clinician review. "
    "The clinician makes the final scoring decision."
)
