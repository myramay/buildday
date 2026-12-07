"""HTTP routes for draft scoring: POST /score and GET /rubric (docs/contracts.md §2)."""
from __future__ import annotations

import base64
import binascii
import hmac
import json
import logging
import os
from functools import lru_cache
from pathlib import Path

from fastapi import APIRouter, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse

from app.config import settings
from app.scoring.engine import BadImage, score_image

log = logging.getLogger("constellate.scoring")
router = APIRouter()

RUBRIC_PATH = Path(__file__).resolve().parents[2] / "rubric.json"
MAX_UPLOAD_BYTES = 15 * 1024 * 1024
SECRET_HEADER = "X-Constellate-Secret"


def _error(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse(status_code=status, content={"error": {"code": code, "message": message}})


def _check_secret(request: Request) -> JSONResponse | None:
    """Return an error response if the shared secret is missing or wrong, else None."""
    expected = settings.shared_secret or os.environ.get("SCORING_SHARED_SECRET", "")
    if not expected:
        if os.environ.get("ALLOW_INSECURE_LOCAL") == "1":
            return None
        return _error(503, "INTERNAL", "Scoring service is not configured: SCORING_SHARED_SECRET is not set.")
    given = request.headers.get(SECRET_HEADER, "")
    if not given or not hmac.compare_digest(given.encode(), expected.encode()):
        return _error(401, "UNAUTHORIZED", f"Missing or invalid {SECRET_HEADER} header.")
    return None


@lru_cache(maxsize=1)
def _rubric() -> dict:
    return json.loads(RUBRIC_PATH.read_text())


@router.get("/rubric")
async def get_rubric(request: Request):
    if (err := _check_secret(request)) is not None:
        return err
    return _rubric()


async def _read_image(request: Request) -> tuple[bytes, str]:
    """Returns (image bytes, model choice). Model: JSON field / form field `model`: "rules" or "default"."""
    choice = "default"
    ctype = request.headers.get("content-type", "").lower()
    if ctype.startswith("multipart/form-data"):
        form = await request.form()
        up = form.get("image")
        if up is None or isinstance(up, str):
            raise BadImage("Multipart request needs a file field named 'image'.")
        data = await up.read()
        choice = str(form.get("model") or "default")
    elif ctype.startswith("application/json") or not ctype:
        try:
            body = await request.json()
        except (json.JSONDecodeError, UnicodeDecodeError):
            raise BadImage("Request body is not valid JSON.")
        b64 = body.get("image_base64") if isinstance(body, dict) else None
        if isinstance(body, dict) and isinstance(body.get("model"), str):
            choice = body["model"]
        if not isinstance(b64, str) or not b64:
            raise BadImage("JSON body needs a non-empty 'image_base64' string.")
        if b64.startswith("data:") and "," in b64:
            b64 = b64.split(",", 1)[1]
        try:
            data = base64.b64decode(b64, validate=False)
        except (binascii.Error, ValueError):
            raise BadImage("'image_base64' is not valid base64.")
    else:
        raise BadImage("Send multipart/form-data with an 'image' file, or JSON with 'image_base64'.")
    if len(data) > MAX_UPLOAD_BYTES:
        raise BadImage(f"Image is larger than {MAX_UPLOAD_BYTES // (1024 * 1024)} MB.")
    return data, (choice if choice in ("rules", "default") else "default")


@router.post("/score")
async def post_score(request: Request):
    if (err := _check_secret(request)) is not None:
        return err
    try:
        data, choice = await _read_image(request)
        return await run_in_threadpool(score_image, data, None if choice == "rules" else "default")
    except BadImage as e:
        return _error(400, "BAD_IMAGE", str(e))
    except Exception:  # pragma: no cover - defensive
        log.exception("scoring failed")
        return _error(500, "INTERNAL", "Scoring failed unexpectedly.")
