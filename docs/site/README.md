# Constellate landing site (`docs/site/`)

One public page for Codegeist judges and the Devpost entry. It is served by the scoring service at
**https://constellate-scoring.fly.dev/** (`scoring-service/app/site/router.py`).

Stack: Vite + React + TypeScript + Tailwind CSS v4, shadcn-style components.

```bash
export PATH=~/.nvm/versions/node/v24.23.0/bin:$PATH
cd docs/site
npm install
npm run dev      # http://localhost:5173
npm run build    # writes to ../../scoring-service/app/static/site/  (commit those files)
```

The build output is committed on purpose: the Fly image copies `scoring-service/app/` as-is and has no
Node toolchain. After changing anything here, run `npm run build` and commit `scoring-service/app/static/site/`.

## Things to edit

| What | Where |
|---|---|
| Demo video button | `VIDEO_URL` in `src/site-config.ts`. Empty string = no "Watch the demo" button. |
| Install / judge guide / code links | `src/site-config.ts` (install link mirrors `docs/INSTALL_LINK.txt`) |
| Agent draft numbers + annotated image | `src/data.ts` and `public/agent-draft-SYN-0003.png` |
| Evaluation numbers | `EVAL` in `src/data.ts` (from `docs/SUBMISSION.md` / `scoring-service/EVAL_RESULTS.md`) |
| Page copy | `src/components/sections.tsx` |

### Regenerating the annotated drawing

`public/agent-draft-SYN-0003.png` and `ELEMENTS` in `src/data.ts` are the real output of our engine on the
synthetic seed drawing, not a mock-up. To regenerate (from `scoring-service/`):

```bash
.venv/bin/python -I -c "
import sys, json, base64; sys.path.insert(0, '.')
from app.scoring.engine import score_image
r = score_image(open('synth/seed_set/SYN-0003.png', 'rb').read())
open('../docs/site/public/agent-draft-SYN-0003.png', 'wb').write(base64.b64decode(r['annotated_image']))
print(r['total_score'], r['overall_confidence'], [(e['element_id'], e['score'], e['confidence']) for e in r['per_element']])
"
```

Then update `DRAFT` / `ELEMENTS` in `src/data.ts` to match the printed values.

## Why the components live in `src/components/ui/`

This follows the [shadcn/ui](https://ui.shadcn.com) convention:

- **shadcn components are copied into your code, not installed as a package.** The convention is that these
  copied primitives (`button.tsx`, `tabs.tsx`, `card.tsx`) live in `components/ui/`, and the page's own
  composed sections live one level up in `components/` (`product-preview.tsx`, `sections.tsx`).
- **CLI compatibility.** `npx shadcn add <component>` writes to the `ui` alias (`@/components/ui`) and
  imports `cn` from `@/lib/utils`. Keeping the same folders and the `@/` path alias means future
  components drop in without edits, and Magic UI components (like `border-beam.tsx`) install into the
  same folder.
- **A clear line between primitives and product.** Anything in `ui/` is generic and restyleable through the
  tokens in `src/index.css`; nothing in it knows about Constellate.

`border-beam.tsx` is Magic UI's CSS BorderBeam. Its `animate-border-beam` keyframe (`offset-distance`
0% → 100%) is defined in the Tailwind v4 `@theme` block in `src/index.css`. It is hidden when the user
prefers reduced motion.

## Content rules

- Synthetic demo data only; the preview carries a visible "Synthetic" label and the page has a persistent
  disclaimer bar.
- "Draft score for clinician review": the clinician always has the final say.
- Our own CCF-1 figure and imagery only: no stock photos of children, no copyrighted figure images.
