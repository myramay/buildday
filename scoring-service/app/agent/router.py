"""FastAPI router for the Constellate Scoring Agent (workstream B).

- POST /a2a/json-rpc                  A2A 1.0 JSON-RPC (rovo:agentConnector `constellate-scoring-agent`)
- POST /forge/actions/score-work-item Rovo `action` `score-work-item` (Forge Remote endpoint)
Both are authenticated by the Forge Invocation Token (see fit.py).
"""
from __future__ import annotations

import asyncio
import json
import logging
import os

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from app.agent import a2a
from app.agent.fit import ATLASSIAN_FORGE_JWKS_URL, FitError, FitVerifier
from app.agent.service import AgentService
from app.agent.task_store import TaskStore
from app.config import settings
from app.scoring import learned, model_store

log = logging.getLogger("constellate.agent")

router = APIRouter()
_service: AgentService | None = None


def get_service() -> AgentService:
    global _service
    if _service is None:
        if settings.skip_fit_verification:
            log.warning("SKIP_FIT_VERIFICATION=1: Forge Invocation Tokens are NOT verified (local tests only)")
        _service = AgentService(
            store=TaskStore(settings.data_dir),
            verifier=FitVerifier(
                audience=settings.forge_app_id,
                jwks_url=os.environ.get("FORGE_JWKS_URL", ATLASSIAN_FORGE_JWKS_URL),
                skip_verification=settings.skip_fit_verification,
            ),
            action_budget_s=float(os.environ.get("ACTION_SYNC_BUDGET_S", "45")),
        )
    return _service


def set_service(service: AgentService | None) -> None:
    """Inject a service (tests)."""
    global _service
    _service = service


def _unauthorized(exc: FitError) -> JSONResponse:
    return JSONResponse(status_code=401, content={"error": {"code": "UNAUTHORIZED", "message": str(exc)}})


@router.post("/a2a/json-rpc")
async def a2a_json_rpc(request: Request):
    svc = get_service()
    try:
        ctx = await svc.verifier.context_from_headers(request.headers)
    except FitError as exc:
        log.warning("A2A request rejected: %s", exc)
        return _unauthorized(exc)
    try:
        body = json.loads(await request.body())
    except (ValueError, UnicodeDecodeError):
        return JSONResponse(status_code=400, content=a2a.rpc_error(None, a2a.PARSE_ERROR, "Parse error"))
    try:
        return JSONResponse(content=await svc.handle_rpc(body, ctx))
    except Exception:
        log.exception("A2A handler error")
        req_id = body.get("id") if isinstance(body, dict) else None
        return JSONResponse(content=a2a.rpc_error(req_id, a2a.INTERNAL_ERROR, "Internal error"))


async def _fit_json(request: Request):
    """Verify the FIT and parse a JSON body. Returns (ctx, body) or a JSONResponse error."""
    svc = get_service()
    try:
        ctx = await svc.verifier.context_from_headers(request.headers)
    except FitError as exc:
        log.warning("learning request rejected: %s", exc)
        return _unauthorized(exc), None
    try:
        raw = await request.body()
        body = json.loads(raw) if raw else {}
    except (ValueError, UnicodeDecodeError):
        return JSONResponse(status_code=400, content={"error": {"code": "BAD_REQUEST", "message": "Body is not JSON"}}), None
    if not isinstance(body, dict):
        return JSONResponse(status_code=400, content={"error": {"code": "BAD_REQUEST", "message": "Body must be an object"}}), None
    if not ctx.install_key:
        return JSONResponse(status_code=400, content={"error": {"code": "NO_INSTALLATION",
                                                                  "message": "The FIT does not identify the site."}}), None
    return ctx, body


@router.post("/forge/learning/train")
async def learning_train(request: Request):
    """Retrain the learned layer from clinician-reviewed elements (called by the Forge app).

    Body: {"examples": [{element_id, measurements, rule_score, final_score, group}], "current": model|null}
    The new model is switched on here only if it beats the rules and the current model on held-out
    reviews; Forge stores whatever comes back as `active` (it is the source of truth).
    """
    ctx, body = await _fit_json(request)
    if body is None:
        return ctx
    examples = body.get("examples")
    if not isinstance(examples, list) or len(examples) > 50_000:
        return JSONResponse(status_code=400, content={"error": {"code": "BAD_REQUEST",
                                                                  "message": "examples must be a list (max 50,000)"}})
    base = learned.default_model()
    if base is None:
        return JSONResponse(status_code=503, content={"error": {"code": "NO_BASE_MODEL",
                                                                  "message": "The pre-trained model is missing."}})
    current = body.get("current") if learned.valid_model(body.get("current")) else None
    model, report = await asyncio.to_thread(learned.learn, examples, base, current)
    rec = model_store.get(ctx.install_key) or {}
    mode = rec.get("mode", "learned")
    if report.get("activate") and model is not None:
        model_store.put(ctx.install_key, mode, model)
    return JSONResponse(content={"ok": True, "report": report,
                                 "model": model if report.get("activate") else None,
                                 **model_store.describe(ctx.install_key)})


@router.post("/forge/learning/sync")
async def learning_sync(request: Request):
    """Set (or just report) this installation's scoring mode and model. Body: {"mode"?, "model"?}.

    An empty body only reports the current state. Forge calls this after a restart of this service
    (when the reported model id differs from the one in Forge storage) and to switch modes.
    """
    ctx, body = await _fit_json(request)
    if body is None:
        return ctx
    if "mode" in body or "model" in body:
        mode = body.get("mode") or (model_store.get(ctx.install_key) or {}).get("mode", "learned")
        model = body.get("model")
        try:
            model_store.put(ctx.install_key, mode, model if model else None)
        except ValueError as exc:
            return JSONResponse(status_code=400, content={"error": {"code": "BAD_REQUEST", "message": str(exc)}})
    return JSONResponse(content={"ok": True, **model_store.describe(ctx.install_key)})


@router.post("/forge/actions/score-work-item")
async def score_work_item_action(request: Request):
    svc = get_service()
    try:
        ctx = await svc.verifier.context_from_headers(request.headers)
    except FitError as exc:
        log.warning("action request rejected: %s", exc)
        return _unauthorized(exc)
    try:
        raw = await request.body()
        body = json.loads(raw) if raw else {}
    except (ValueError, UnicodeDecodeError):
        return JSONResponse(status_code=400, content={"error": {"code": "BAD_REQUEST", "message": "Body is not JSON"}})
    return JSONResponse(content=await svc.handle_action(body, ctx))
