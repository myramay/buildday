"""Durable A2A task store (SQLite in settings.data_dir) so GetTask survives restarts.

Only task metadata and the user-visible status text are stored. OAuth tokens are
never persisted: they live in memory for the lifetime of the pipeline run.
"""
from __future__ import annotations

import json
import os
import sqlite3
import threading
from dataclasses import dataclass, field
from typing import Any

from app.agent import a2a

SCHEMA = """
CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    context_id TEXT NOT NULL,
    state TEXT NOT NULL,
    message TEXT NOT NULL DEFAULT '',
    issue_key TEXT,
    issue_id TEXT,
    invocation_type TEXT,
    cloud_id TEXT,
    run_id TEXT,
    artifacts TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS tasks_context ON tasks(context_id);
"""


@dataclass
class TaskRecord:
    id: str
    context_id: str
    state: str
    message: str = ""
    issue_key: str | None = None
    issue_id: str | None = None
    invocation_type: str | None = None
    cloud_id: str | None = None
    run_id: str | None = None
    artifacts: list = field(default_factory=list)
    created_at: str = ""
    updated_at: str = ""

    def to_a2a(self) -> dict[str, Any]:
        return a2a.task_json(self.id, self.context_id, self.state, self.message, self.updated_at, self.artifacts)


class TaskStore:
    def __init__(self, data_dir: str, filename: str = "agent_tasks.db"):
        os.makedirs(data_dir, exist_ok=True)
        self.path = os.path.join(data_dir, filename)
        self._lock = threading.Lock()
        self._conn = sqlite3.connect(self.path, check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        with self._lock, self._conn:
            self._conn.executescript(SCHEMA)

    def recover_interrupted(self) -> int:
        """Tasks left WORKING by a previous process can never finish (tokens were in memory)."""
        msg = (
            "The Constellate scoring service restarted while this task was running. "
            "Please re-assign the work item to the agent to try again."
        )
        with self._lock, self._conn:
            cur = self._conn.execute(
                "UPDATE tasks SET state=?, message=?, updated_at=? WHERE state IN (?, ?)",
                (a2a.FAILED, msg, a2a.now_iso(), a2a.WORKING, a2a.SUBMITTED),
            )
            return cur.rowcount

    def create(self, rec: TaskRecord) -> TaskRecord:
        ts = a2a.now_iso()
        rec.created_at = rec.created_at or ts
        rec.updated_at = ts
        with self._lock, self._conn:
            self._conn.execute(
                "INSERT INTO tasks (id, context_id, state, message, issue_key, issue_id, invocation_type,"
                " cloud_id, run_id, artifacts, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                (
                    rec.id, rec.context_id, rec.state, rec.message, rec.issue_key, rec.issue_id,
                    rec.invocation_type, rec.cloud_id, rec.run_id, json.dumps(rec.artifacts),
                    rec.created_at, rec.updated_at,
                ),
            )
        return rec

    def get(self, task_id: str) -> TaskRecord | None:
        with self._lock:
            row = self._conn.execute("SELECT * FROM tasks WHERE id=?", (task_id,)).fetchone()
        return self._row(row) if row else None

    def active_in_context(self, context_id: str) -> TaskRecord | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM tasks WHERE context_id=? AND state IN (?, ?) ORDER BY created_at DESC LIMIT 1",
                (context_id, a2a.WORKING, a2a.SUBMITTED),
            ).fetchone()
        return self._row(row) if row else None

    def update(self, task_id: str, *, state: str | None = None, message: str | None = None,
               run_id: str | None = None, artifacts: list | None = None,
               only_if_not_canceled: bool = True) -> TaskRecord | None:
        """Update a task. By default a CANCELED task is never moved to another state."""
        sets, args = ["updated_at=?"], [a2a.now_iso()]
        if state is not None:
            sets.append("state=?"); args.append(state)
        if message is not None:
            sets.append("message=?"); args.append(message)
        if run_id is not None:
            sets.append("run_id=?"); args.append(run_id)
        if artifacts is not None:
            sets.append("artifacts=?"); args.append(json.dumps(artifacts))
        where = "id=?"
        args.append(task_id)
        if only_if_not_canceled:
            where += " AND state != ?"
            args.append(a2a.CANCELED)
        with self._lock, self._conn:
            self._conn.execute(f"UPDATE tasks SET {', '.join(sets)} WHERE {where}", args)
        return self.get(task_id)

    def cancel(self, task_id: str) -> TaskRecord | None:
        """Mark canceled if not terminal. Returns the record (state shows the outcome)."""
        rec = self.get(task_id)
        if rec is None or rec.state in a2a.TERMINAL_STATES:
            return rec
        return self.update(task_id, state=a2a.CANCELED, message="Scoring was canceled. No further changes will be made to the work item.")

    def is_canceled(self, task_id: str) -> bool:
        rec = self.get(task_id)
        return rec is not None and rec.state == a2a.CANCELED

    @staticmethod
    def _row(row: sqlite3.Row) -> TaskRecord:
        return TaskRecord(
            id=row["id"], context_id=row["context_id"], state=row["state"], message=row["message"],
            issue_key=row["issue_key"], issue_id=row["issue_id"], invocation_type=row["invocation_type"],
            cloud_id=row["cloud_id"], run_id=row["run_id"], artifacts=json.loads(row["artifacts"] or "[]"),
            created_at=row["created_at"], updated_at=row["updated_at"],
        )
