"""Which learned model each Constellate installation uses (one per Jira site + Forge environment).

Forge app storage (KVS) is the source of truth: the Forge app sends the active model here after
every retrain and whenever the dashboard opens (POST /forge/learning/sync). This store is a cache in
DATA_DIR so a restart does not lose it; if it is lost anyway, the agent falls back to the bundled
pre-trained model until Forge syncs again.

Record: {"mode": "learned" | "rules", "model": <learned model dict> | None, "updated_at": ISO}
  mode "learned" + model None  -> bundled pre-trained model
  mode "learned" + model       -> that (clinic-retrained) model
  mode "rules"                 -> rule-based engine only
"""
from __future__ import annotations

import json
import logging
import os
import re
import threading
from datetime import datetime, timezone

from app.config import settings
from app.scoring import learned

log = logging.getLogger("constellate.models")
_lock = threading.Lock()
_cache: dict[str, dict] = {}
MODES = ("learned", "rules")


def _path(key: str) -> str:
    safe = re.sub(r"[^A-Za-z0-9_.-]", "_", key)[:200]
    return os.path.join(settings.data_dir, "models", f"{safe}.json")


def get(key: str | None) -> dict | None:
    if not key:
        return None
    with _lock:
        if key in _cache:
            return _cache[key]
        try:
            with open(_path(key), encoding="utf-8") as fh:
                rec = json.load(fh)
        except (OSError, ValueError):
            return None
        _cache[key] = rec
        return rec


def put(key: str, mode: str, model: dict | None) -> dict:
    if mode not in MODES:
        raise ValueError(f"mode must be one of {MODES}")
    if model is not None and not learned.valid_model(model):
        raise ValueError("model is not a valid learned model")
    rec = {"mode": mode, "model": model, "updated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")}
    with _lock:
        _cache[key] = rec
        try:
            os.makedirs(os.path.dirname(_path(key)), exist_ok=True)
            tmp = _path(key) + ".tmp"
            with open(tmp, "w", encoding="utf-8") as fh:
                json.dump(rec, fh)
            os.replace(tmp, _path(key))
        except OSError as exc:  # the in-memory copy still works until a restart
            log.warning("could not persist model for %s: %s", key, exc)
    return rec


def model_arg(key: str | None):
    """The `model` argument for engine.score_image for this installation."""
    rec = get(key)
    if not rec:
        return "default"
    if rec.get("mode") == "rules":
        return None
    return rec.get("model") or "default"


def describe(key: str | None) -> dict:
    rec = get(key) or {"mode": "learned", "model": None}
    model = rec.get("model") if rec.get("mode") == "learned" else None
    if rec.get("mode") == "rules":
        active = {"kind": "rules", "id": "rules-ccf-1.0"}
    else:
        m = model or learned.default_model() or {}
        active = {"kind": "learned" if m else "rules", "id": m.get("id", "rules-ccf-1.0"), "source": m.get("source"),
                  "trained_on": m.get("trained_on") or {}}
    return {"mode": rec.get("mode", "learned"), "active": active, "updated_at": rec.get("updated_at")}


def clear_cache() -> None:  # tests
    with _lock:
        _cache.clear()
