"""Agent service: A2A JSON-RPC dispatch, background pipeline runs, Rovo action handling."""
from __future__ import annotations

import asyncio
import logging
import re
from typing import Any, Callable

import httpx

from app.agent import a2a, formatting
from app.agent.fit import FitVerifier, ForgeContext
from app.agent.jira_client import JiraClient, JiraError
from app.agent.pipeline import PipelineOutcome, PipelineRequest, run_pipeline
from app.agent.scorer import ScoreFn, resolve_scorer
from app.agent.task_store import TaskRecord, TaskStore
from app.scoring import model_store

log = logging.getLogger("constellate.agent")

ISSUE_KEY_RE = re.compile(r"\b([A-Z][A-Z0-9_]+-\d+)\b")
CHAT_SCORE_RE = re.compile(r"\bscore\b", re.IGNORECASE)


class AgentService:
    def __init__(
        self,
        store: TaskStore,
        verifier: FitVerifier,
        jira_transport: httpx.AsyncBaseTransport | None = None,
        scorer_resolver: Callable[[], ScoreFn] = resolve_scorer,
        action_budget_s: float = 45.0,
    ):
        self.store = store
        self.verifier = verifier
        self.jira_transport = jira_transport
        self.scorer_resolver = scorer_resolver
        self.action_budget_s = action_budget_s
        self._running: dict[str, asyncio.Task] = {}
        recovered = store.recover_interrupted()
        if recovered:
            log.warning("marked %d interrupted task(s) as failed", recovered)

    # ------------------------------------------------------------------ helpers
    def _jira(self, ctx: ForgeContext) -> JiraClient:
        return JiraClient(ctx.jira_base_url(), ctx.system_token, ctx.user_token, transport=self.jira_transport)

    def _start(self, rec: TaskRecord, ctx: ForgeContext, issue_ref: str) -> TaskRecord:
        """Mark the task WORKING and run the pipeline in the background."""
        try:
            jira = self._jira(ctx)
        except (JiraError, Exception) as exc:
            msg = ("I can't reach Jira for this request: no Forge OAuth token was forwarded or the site could "
                   "not be identified. Ask an admin to upgrade the Constellate app so it has its latest permissions.")
            log.warning("cannot start task %s: %s", rec.id, type(exc).__name__)
            return self.store.update(rec.id, state=a2a.AUTH_REQUIRED, message=msg)
        req = PipelineRequest(issue_ref=issue_ref, invocation_type=rec.invocation_type or "UNKNOWN",
                              assigned_at=rec.created_at or a2a.now_iso(), site_url=ctx.site_url,
                              model=model_store.model_arg(ctx.install_key))
        rec = self.store.update(rec.id, state=a2a.WORKING, message=f"Scoring {rec.issue_key or issue_ref}…")
        task = asyncio.create_task(self._run(rec.id, req, jira))
        self._running[rec.id] = task
        task.add_done_callback(lambda _t, tid=rec.id: self._running.pop(tid, None))
        return rec

    async def _run(self, task_id: str, req: PipelineRequest, jira: JiraClient) -> PipelineOutcome | None:
        outcome = None
        try:
            outcome = await run_pipeline(
                req, jira, self.scorer_resolver,
                is_canceled=lambda: self.store.is_canceled(task_id),
                on_progress=lambda m: self.store.update(task_id, message=m),
            )
            self.store.update(task_id, state=outcome.state, message=outcome.message, run_id=outcome.run_id)
            log.info("task %s for %s finished: %s", task_id, outcome.issue_key, outcome.state)
        except Exception:
            log.exception("task %s crashed", task_id)
            self.store.update(task_id, state=a2a.FAILED,
                              message="Scoring failed because of an internal error in the Constellate service.")
        finally:
            await jira.aclose()
        return outcome

    async def wait_idle(self, timeout: float = 10.0) -> None:
        """Test helper: wait for background runs to finish."""
        if self._running:
            await asyncio.wait(list(self._running.values()), timeout=timeout)

    # ------------------------------------------------------------------ JSON-RPC
    async def handle_rpc(self, body: Any, ctx: ForgeContext) -> dict:
        if not isinstance(body, dict) or body.get("jsonrpc") != "2.0" or not isinstance(body.get("method"), str):
            return a2a.rpc_error(body.get("id") if isinstance(body, dict) else None, a2a.INVALID_REQUEST, "Invalid request.")
        req_id = body.get("id")
        method = a2a.METHOD_ALIASES.get(body["method"])
        params = body.get("params") if isinstance(body.get("params"), dict) else {}
        if method is None:
            return a2a.rpc_error(req_id, a2a.METHOD_NOT_FOUND, "Invalid method.")
        if method in ("SendStreamingMessage", "SubscribeToTask"):
            return a2a.rpc_error(req_id, a2a.UNSUPPORTED_OPERATION, "Streaming is not supported by this agent; use SendMessage and GetTask.")
        if method == "SendMessage":
            return self._send_message(req_id, params, ctx)
        task_id = params.get("id") or params.get("taskId")
        rec = self._get_owned(task_id, ctx)
        if rec is None:
            return a2a.rpc_error(req_id, a2a.TASK_NOT_FOUND, "Task not found.")
        if method == "GetTask":
            return a2a.rpc_result(req_id, rec.to_a2a())
        # CancelTask
        if rec.state in a2a.TERMINAL_STATES:
            return a2a.rpc_error(req_id, a2a.TASK_NOT_CANCELABLE, "Task cannot be canceled.")
        rec = self.store.cancel(rec.id)
        log.info("task %s canceled", rec.id)
        return a2a.rpc_result(req_id, rec.to_a2a())

    def _get_owned(self, task_id: Any, ctx: ForgeContext) -> TaskRecord | None:
        """A stored task, only if it belongs to the caller's site (FIT cloud id). Tasks from
        another site are reported as not found so their existence is not revealed."""
        rec = self.store.get(str(task_id)) if task_id else None
        if rec is None or rec.cloud_id != ctx.cloud_id:
            return None
        return rec

    def _send_message(self, req_id: Any, params: dict, ctx: ForgeContext) -> dict:
        message = params.get("message")
        if not isinstance(message, dict):
            return a2a.rpc_error(req_id, a2a.INVALID_PARAMS, "params.message is required.")
        inv = a2a.invocation_from_message(message)
        context_id = message.get("contextId") or a2a.new_id()
        log.info("SendMessage invocationType=%s issue=%s", inv["invocationType"], inv["issueKey"] or inv["issueId"])

        # Follow-up on an existing task (e.g. the user replies after attaching the drawing).
        if message.get("taskId"):
            existing = self._get_owned(message["taskId"], ctx)
            if existing is None:
                return a2a.rpc_error(req_id, a2a.TASK_NOT_FOUND, "Task not found.")
            if existing.state in a2a.ACTIVE_STATES:
                return a2a.rpc_result(req_id, {"task": existing.to_a2a()})
            if existing.state in (a2a.INPUT_REQUIRED, a2a.AUTH_REQUIRED) and (existing.issue_key or existing.issue_id):
                rec = self._start(existing, ctx, existing.issue_key or existing.issue_id)
                return a2a.rpc_result(req_id, {"task": rec.to_a2a()})
            context_id = existing.context_id

        active = self.store.active_in_context(context_id)
        if active is not None:  # only one active task per context
            return a2a.rpc_result(req_id, {"task": active.to_a2a()})

        issue_ref = inv["issueKey"] or inv["issueId"]
        invocation_type = inv["invocationType"]
        if not (invocation_type in a2a.WORK_ITEM_INVOCATIONS and issue_ref):
            # Chat: "score CNST-12" is accepted as a manual trigger; anything else gets help.
            m = ISSUE_KEY_RE.search(inv["text"] or "")
            if invocation_type is None and m and CHAT_SCORE_RE.search(inv["text"]):
                issue_ref, invocation_type = m.group(1), "CHAT"
            else:
                rec = self.store.create(TaskRecord(id=a2a.new_id(), context_id=context_id, state=a2a.COMPLETED,
                                                   message=formatting.HELP_TEXT, invocation_type=invocation_type,
                                                   cloud_id=ctx.cloud_id))
                return a2a.rpc_result(req_id, {"task": rec.to_a2a()})

        rec = self.store.create(TaskRecord(
            id=a2a.new_id(), context_id=context_id, state=a2a.SUBMITTED, message="",
            issue_key=inv["issueKey"] or (issue_ref if not str(issue_ref).isdigit() else None),
            issue_id=inv["issueId"], invocation_type=invocation_type, cloud_id=ctx.cloud_id,
        ))
        rec = self._start(rec, ctx, issue_ref)
        return a2a.rpc_result(req_id, {"task": rec.to_a2a()})

    # ------------------------------------------------------------------ Rovo action
    @staticmethod
    def issue_key_from_action_body(body: Any) -> str | None:
        if not isinstance(body, dict):
            return None
        payload = body.get("payload") if isinstance(body.get("payload"), dict) else {}
        candidates = []
        for src in (payload, body):
            jira_ctx = ((src.get("context") or {}) if isinstance(src.get("context"), dict) else {}).get("jira") or {}
            candidates.append(jira_ctx.get("issueKey") if isinstance(jira_ctx, dict) else None)
        for src in (payload, body, payload.get("inputs") or {}, body.get("inputs") or {}):
            if isinstance(src, dict):
                candidates.append(src.get("issueKey"))
        for c in candidates:
            if isinstance(c, str) and ISSUE_KEY_RE.fullmatch(c.strip().upper()):
                return c.strip().upper()
        for c in candidates:  # e.g. a numeric id
            if c not in (None, ""):
                return str(c).strip()
        return None

    async def handle_action(self, body: Any, ctx: ForgeContext) -> dict:
        issue_ref = self.issue_key_from_action_body(body)
        if not issue_ref:
            return {"status": "input_required",
                    "message": "Tell me which work item to score (for example CNST-12), or run me from the work item."}
        rec = self.store.create(TaskRecord(id=a2a.new_id(), context_id=a2a.new_id(), state=a2a.SUBMITTED,
                                           issue_key=issue_ref, invocation_type="ROVO_ACTION", cloud_id=ctx.cloud_id))
        rec = self._start(rec, ctx, issue_ref)
        task = self._running.get(rec.id)
        if task is None:
            return {"status": "auth_required", "issueKey": issue_ref, "message": rec.message}
        try:
            outcome = await asyncio.wait_for(asyncio.shield(task), timeout=self.action_budget_s)
        except asyncio.TimeoutError:
            return {"status": "started", "issueKey": issue_ref, "taskId": rec.id,
                    "message": f"Scoring {issue_ref} has started and will finish in the background. "
                               f"The draft score will appear as a comment on the work item."}
        final = self.store.get(rec.id)
        result: dict[str, Any] = {
            "status": final.state.replace("TASK_STATE_", "").lower(),
            "issueKey": (outcome.issue_key if outcome else issue_ref),
            "message": final.message,
        }
        if outcome and outcome.draft:
            s = outcome.draft["score"]
            result.update({"runId": outcome.run_id, "totalScore": s.get("total_score"),
                           "maxTotal": s.get("max_total"), "overallConfidence": s.get("overall_confidence"),
                           "flags": [f.get("code") for f in s.get("flags") or []],
                           "synthetic": True})
        return result
