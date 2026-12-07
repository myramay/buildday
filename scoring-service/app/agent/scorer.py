"""Resolve the in-process scoring engine (workstream A) lazily.

- MOCK_SCORER=1           -> app.agent.mock_scorer (tests / local simulation only)
- app.scoring.engine      -> real engine `score_image(image_bytes) -> dict`
- engine not importable   -> ScorerUnavailable (the run FAILS with an explanatory comment)
"""
from __future__ import annotations

import logging
import os
from typing import Callable

log = logging.getLogger("constellate.agent.scorer")

ScoreFn = Callable[[bytes], dict]


class ScorerUnavailable(RuntimeError):
    pass


def resolve_scorer() -> ScoreFn:
    if os.environ.get("MOCK_SCORER") == "1":
        from app.agent.mock_scorer import score_image as mock

        log.warning("MOCK_SCORER=1: using the mock scorer (test only)")
        return mock
    try:
        from app.scoring.engine import score_image  # type: ignore
    except ImportError as exc:
        raise ScorerUnavailable(
            "The scoring engine is not available on this service (app.scoring.engine missing)."
        ) from exc
    return score_image
