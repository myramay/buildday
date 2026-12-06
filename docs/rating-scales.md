# Rating scales (configurable)

Constellate does **not** ship any copyrighted or proprietary rating scale. The demo uses our own generic checklist, the **Constellate Behavior Checklist (demo)** (scale id `cbc-demo-1`). The item wording was written for this demo. It has not been validated and is not a clinical instrument. All rating data in the app is **synthetic**.

The scale definition lives in code at `forge-app/src/intake/scales.js` (`SCALES`). Everything that reads ratings takes its domains from the scale definition, so another scale can be added without code changes elsewhere.

## Ratings object (stored in `constellate.case.parentRatings` / `.teacherRatings`)

```json
{
  "scale": "cbc-demo-1",
  "informant": "parent",
  "completedAt": "2026-12-01T10:00:00Z",
  "items": [
    { "id": "A1", "domain": "attention", "text": "Loses track of a task before it is finished.", "value": 2 }
  ],
  "domainScores": { "attention": 2.25, "hyperactivity": 1.5, "mood": 0.75, "social": 1.0, "learning": 1.25 }
}
```

| Field | Notes |
|---|---|
| `scale` | Scale id, a key in `SCALES`. Unknown ids are tolerated: domains then come from `domainScores`. |
| `informant` | `"parent"` or `"teacher"`. |
| `completedAt` | ISO-8601. |
| `items[].value` | An integer from `0` to `3` (see the response options below). |
| `domainScores` | The **mean** item value per domain, rounded to 2 dp. Its range is 0–3. If it is missing, the app computes it from `items`. |

When ratings are present, the form counts as received. A form also counts as received when `parentFormStatus`/`teacherFormStatus` is `"received"`, or when the form's child item is in a Done status.

## cbc-demo-1

Response options (all items):

| Value | Label |
|---|---|
| 0 | Never or rarely |
| 1 | Sometimes |
| 2 | Often |
| 3 | Very often |

There are 5 domains with 4 items each, 20 items in total:

| Domain id | Label | Items |
|---|---|---|
| `attention` | Attention | A1 Loses track of a task before it is finished · A2 Needs reminders to start or return to work · A3 Misses details in instructions · A4 Is drawn away by sounds or movement nearby |
| `hyperactivity` | Activity level | H1 Finds it hard to stay seated when expected to · H2 Moves or fidgets more than peers · H3 Answers before a question is finished · H4 Finds waiting for a turn difficult |
| `mood` | Mood | M1 Seems worried or tense · M2 Gets upset quickly when plans change · M3 Seems sad or low in energy · M4 Takes a long time to calm down |
| `social` | Social | S1 Finds it hard to join in with others · S2 Has trouble taking turns in conversation · S3 Prefers to play or work alone · S4 Misreads how others are feeling |
| `learning` | Learning | L1 Finds reading tasks effortful · L2 Finds written work effortful · L3 Needs extra time to learn new steps · L4 Forgets recently learned material |

The parent and teacher forms use the same items, so their domain scores can be compared directly.

## Informant conflicts

`flag-informant-conflicts` flags a domain when `|parent − teacher| ≥ threshold`.

- **Default threshold:** `1.0` scale point on the 0–3 mean.
- **Override for one call:** pass the action input `threshold`.
- **Override site-wide:** set the KVS key `config:conflictThreshold` to a number.

A flag prompts the clinician to explore the difference with both informants. It is not an interpretation. If the two forms use different scales, the result says the comparison is approximate.

## Adding a scale

1. Add an object to `SCALES` in `forge-app/src/intake/scales.js` with these fields: `id`, `name`, `minValue`, `maxValue`, `options`, `domainScoring: "mean"`, `domains: [{id, label}]` and `items: [{id, domain, text}]`.
2. Store ratings with `scale: "<your id>"`.
3. Use only scales that are freely available for this use, or your own items. Do not add copyrighted instruments or their item wording.
