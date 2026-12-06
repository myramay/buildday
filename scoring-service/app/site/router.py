"""Public landing page for judges and the Devpost page, served at GET /.

The site source lives in docs/site/ (Vite + React); `npm run build` there writes the built files to
app/static/site/. This router serves, and only serves, what that build produced:

- GET /                 -> index.html
- GET /assets/{file}    -> hashed JS/CSS/font bundles (long cache)
- GET /<top-level file> -> one explicit route per file copied from docs/site/public/
                           (e.g. /favicon.svg, /agent-draft-SYN-0003.png)

There is deliberately no catch-all route, so the API paths (/healthz, /rubric, /score,
/a2a/json-rpc, /forge/actions/score-work-item) keep their own 404/405 behaviour.
"""
from __future__ import annotations

from pathlib import Path

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse

SITE_DIR = Path(__file__).resolve().parents[1] / "static" / "site"
ASSETS_DIR = SITE_DIR / "assets"
INDEX = SITE_DIR / "index.html"

# Never let a static file take over an API path, whatever the build produced.
RESERVED = {"healthz", "rubric", "score", "a2a", "forge", "assets", "docs", "redoc", "openapi.json"}

router = APIRouter(include_in_schema=False)


@router.get("/")
def site_index():
    if not INDEX.is_file():
        raise HTTPException(status_code=404, detail="Site not built.")
    return FileResponse(INDEX, media_type="text/html", headers={"Cache-Control": "no-cache"})


@router.get("/assets/{name}")
def site_asset(name: str):
    path = (ASSETS_DIR / name).resolve()
    if path.parent != ASSETS_DIR.resolve() or not path.is_file():
        raise HTTPException(status_code=404, detail="Not found.")
    # Vite content-hashes everything under assets/, so it can be cached forever.
    return FileResponse(path, headers={"Cache-Control": "public, max-age=31536000, immutable"})


def _add_public_file(path: Path) -> None:
    def serve():
        return FileResponse(path, headers={"Cache-Control": "public, max-age=3600"})

    router.add_api_route(f"/{path.name}", serve, methods=["GET"], name=f"site_{path.name}")


if SITE_DIR.is_dir():
    for _p in sorted(SITE_DIR.iterdir()):
        if _p.is_file() and _p.name != "index.html" and _p.name not in RESERVED and not _p.name.startswith("."):
            _add_public_file(_p)
