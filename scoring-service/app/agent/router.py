"""FastAPI router for the Constellate Scoring Agent (workstream B).

- POST /a2a/json-rpc                  A2A 1.0 JSON-RPC (rovo:agentConnector `constellate-scoring-agent`)
- POST /forge/actions/score-work-item Rovo `action` `score-work-item` (Forge Remote endpoint)
Both are authenticated by the Forge Invocation Token (see fit.py).
"""
from __future__ import annotations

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
