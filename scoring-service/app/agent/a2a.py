"""A2A 1.0 JSON-RPC wire helpers, mirroring atlassian-labs/explore-forge-remote-agent.

Wire shapes (as produced by @a2a-js/sdk 1.x and asserted in the sample's tests):
- request parts:  {"text": "..."} or {"data": {...}}
- response task:  {"id", "contextId", "status": {"state", "message", "timestamp"}, "artifacts", "history", "metadata"}
- status message: {"role": "ROLE_AGENT", "parts": [{"text", "mediaType": "text/markdown", "metadata": {}}],
                   "messageId", "taskId", "contextId", "metadata", "extensions", "referenceTaskIds"}
- SendMessage replies {"result": {"task": <task>}}; GetTask / CancelTask reply {"result": <task>}.
"""
from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any

# Task states (A2A 1.0 protobuf enum names, as JSON strings).
WORKING = "TASK_STATE_WORKING"
COMPLETED = "TASK_STATE_COMPLETED"
FAILED = "TASK_STATE_FAILED"
CANCELED = "TASK_STATE_CANCELED"
INPUT_REQUIRED = "TASK_STATE_INPUT_REQUIRED"
AUTH_REQUIRED = "TASK_STATE_AUTH_REQUIRED"
REJECTED = "TASK_STATE_REJECTED"
SUBMITTED = "TASK_STATE_SUBMITTED"

TERMINAL_STATES = {COMPLETED, FAILED, CANCELED, REJECTED}
ACTIVE_STATES = {WORKING, SUBMITTED}

# JSON-RPC / A2A error codes.
PARSE_ERROR = -32700
INVALID_REQUEST = -32600
METHOD_NOT_FOUND = -32601
INVALID_PARAMS = -32602
INTERNAL_ERROR = -32603
TASK_NOT_FOUND = -32001
TASK_NOT_CANCELABLE = -32002
UNSUPPORTED_OPERATION = -32004

# A2A 1.0 method names, plus the A2A 0.3 aliases used by older clients.
METHOD_ALIASES = {
    "SendMessage": "SendMessage",
    "message/send": "SendMessage",
    "GetTask": "GetTask",
    "tasks/get": "GetTask",
    "CancelTask": "CancelTask",
    "tasks/cancel": "CancelTask",
    "SendStreamingMessage": "SendStreamingMessage",
    "message/stream": "SendStreamingMessage",
    "SubscribeToTask": "SubscribeToTask",
    "tasks/resubscribe": "SubscribeToTask",
}

# Jira invocation types that carry a work item for us to score.
WORK_ITEM_INVOCATIONS = {
    "ISSUE_ASSIGNMENT",
    "ISSUE_COMMENT_MENTION",
    "ISSUE_MANUAL_TRIGGER",
    "ISSUE_WORKFLOW_ASSIGNMENT",
}


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def new_id() -> str:
    return str(uuid.uuid4())


def text_part(text: str) -> dict[str, Any]:
    return {"text": text, "mediaType": "text/markdown", "metadata": {}}


def agent_message(task_id: str, context_id: str, text: str) -> dict[str, Any]:
    return {
        "role": "ROLE_AGENT",
        "parts": [text_part(text)] if text else [],
        "messageId": new_id(),
        "taskId": task_id,
        "contextId": context_id,
        "metadata": {},
        "extensions": [],
        "referenceTaskIds": [],
    }


def task_json(
    task_id: str,
    context_id: str,
    state: str,
    text: str,
    timestamp: str,
    artifacts: list | None = None,
) -> dict[str, Any]:
    return {
        "id": task_id,
        "contextId": context_id,
        "status": {
            "state": state,
            "message": agent_message(task_id, context_id, text),
            "timestamp": timestamp,
        },
        "artifacts": artifacts or [],
        "history": [],
        "metadata": {},
    }


def rpc_result(req_id: Any, result: Any) -> dict[str, Any]:
    return {"jsonrpc": "2.0", "id": req_id, "result": result}


def rpc_error(req_id: Any, code: int, message: str, data: Any = None) -> dict[str, Any]:
    err: dict[str, Any] = {"code": code, "message": message}
    if data is not None:
        err["data"] = data
    return {"jsonrpc": "2.0", "id": req_id, "error": err}


def split_parts(parts: Any) -> tuple[list[str], list[dict]]:
    """Return (texts, data objects) from a message's parts.

    Accepts the wire form ({"text"} / {"data"}) and the SDK's internal
    {"content": {"$case": ..., "value": ...}} form, like the sample does.
    """
    texts: list[str] = []
    data: list[dict] = []
    if not isinstance(parts, list):
        return texts, data
    for part in parts:
        if not isinstance(part, dict):
            continue
        content = part.get("content") if isinstance(part.get("content"), dict) else {}
        t = part.get("text", content.get("value") if content.get("$case") == "text" else None)
        if isinstance(t, str):
            texts.append(t)
        d = part.get("data", content.get("value") if content.get("$case") == "data" else None)
        if isinstance(d, dict):
            data.append(d)
    return texts, data


def invocation_from_message(message: dict) -> dict[str, Any]:
    """Extract Jira's invocation data (userAccountId, invocationType, issue, comment...)."""
    texts, data = split_parts(message.get("parts"))
    ctx: dict[str, Any] = {}
    for d in data:
        candidate = d.get("invocationContext") if isinstance(d.get("invocationContext"), dict) else d
        if candidate:
            ctx = candidate
            break
    issue = ctx.get("issue") or ctx.get("workItem") or {}
    fields = issue.get("fields") if isinstance(issue, dict) and isinstance(issue.get("fields"), dict) else {}
    return {
        "text": "\n".join(texts),
        "invocationType": ctx.get("invocationType"),
        "userAccountId": ctx.get("userAccountId"),
        "agentAccountId": ctx.get("agentAccountId"),
        "issueId": str(issue.get("id")) if isinstance(issue, dict) and issue.get("id") is not None else None,
        "issueKey": fields.get("key") or (issue.get("key") if isinstance(issue, dict) else None),
        "summary": fields.get("summary"),
        "comment": ctx.get("comment"),
    }
