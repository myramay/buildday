/**
 * Real engine output, not hand-written: produced by
 *   scoring-service/app/scoring/engine.py score_image()
 * on the synthetic seed drawing scoring-service/synth/seed_set/SYN-0003.png (rubric ccf-1.0).
 * The annotated PNG from the same run is public/agent-draft-SYN-0003.png.
 */
export type Score = 0 | 0.5 | 1 | 2

export interface ElementDraft {
  id: string
  name: string
  score: Score
  confidence: number
  note: string
}

export const DRAFT = {
  child: "SYN-0003",
  rubric: "ccf-1.0",
  total: 18.5,
  max: 36,
  overallConfidence: 0.78,
  flag: { code: "ELEMENT_LOW_CONFIDENCE", message: "1 element(s) need a closer look.", elementIds: ["E09"] },
  image: "/agent-draft-SYN-0003.png",
}

export const ELEMENTS: ElementDraft[] = [
  { id: "E01", name: "Base rectangle", score: 2, confidence: 0.93, note: "Present, accurate and correctly placed." },
  { id: "E02", name: "Diagonal cross", score: 2, confidence: 0.93, note: "Present, accurate and correctly placed." },
  { id: "E03", name: "Horizontal midline", score: 2, confidence: 0.93, note: "Present, accurate and correctly placed." },
  { id: "E04", name: "Vertical midline", score: 2, confidence: 0.93, note: "Present, accurate and correctly placed." },
  { id: "E05", name: "Roof triangle", score: 1, confidence: 0.75, note: "Present in the right area, but the shape differs noticeably from the model." },
  { id: "E06", name: "Right pennant", score: 1, confidence: 0.77, note: "Shape looks right, but it sits lower and further left than expected (about 14% of the rectangle width off)." },
  { id: "E07", name: "Dotted circle (upper left)", score: 0, confidence: 0.7, note: "Not found in the expected area, or not recognisable." },
  { id: "E08", name: "Small square (lower left)", score: 0, confidence: 0.7, note: "Not found in the expected area, or not recognisable." },
  { id: "E09", name: "Parallel ticks (upper right)", score: 0.5, confidence: 0.45, note: "Recognisable, but part of it appears to be missing or incomplete and it sits lower and further right than expected (about 19% of the rectangle width off)." },
  { id: "E10", name: "Wave line (lower right)", score: 2, confidence: 0.93, note: "Present, accurate and correctly placed." },
  { id: "E11", name: "Star above roof", score: 0, confidence: 0.7, note: "Not found in the expected area, or not recognisable." },
  { id: "E12", name: "Left antenna", score: 0, confidence: 0.7, note: "Not found in the expected area, or not recognisable." },
  { id: "E13", name: "Center diamond", score: 0, confidence: 0.7, note: "Not found in the expected area, or not recognisable." },
  { id: "E14", name: "Base stand", score: 0, confidence: 0.7, note: "Not found in the expected area, or not recognisable." },
  { id: "E15", name: "Cross in small square", score: 1, confidence: 0.72, note: "Present in the right area, but the shape differs noticeably from the model." },
  { id: "E16", name: "Crescent beside roof", score: 2, confidence: 0.77, note: "Present, accurate and correctly placed." },
  { id: "E17", name: "Bottom edge ticks", score: 1, confidence: 0.77, note: "Shape looks right, but it sits lower and further right than expected (about 14% of the rectangle width off)." },
  { id: "E18", name: "Corner arrow", score: 2, confidence: 0.93, note: "Present, accurate and correctly placed." },
]

/** Held-out synthetic evaluation (docs/SUBMISSION.md, scoring-service/EVAL_RESULTS.md). */
export const EVAL = {
  drawings: 30,
  ratings: 540,
  exact: 81.9,
  withinOne: 95.2,
  mae: 1.02,
  maeMax: 36,
  r: 0.98,
  confRight: 0.83,
  confWrong: 0.61,
  hardest: [
    { id: "E15", name: "Cross in small square", exact: 57 },
    { id: "E08", name: "Small square", exact: 67 },
  ],
}
