"""Constellate scoring service: /score (CV draft scoring) + A2A remote for the assignable agent.

Lead-owned wiring. Workstream A owns app/scoring/*, workstream B owns app/agent/*.
"""
from fastapi import FastAPI

from app.config import settings
from app.contracts import RUBRIC_VERSION

app = FastAPI(title="Constellate Scoring Service", version=settings.version)


@app.get("/healthz")
def healthz():
    return {
        "status": "ok",
        "service": "constellate-scoring",
        "version": settings.version,
        "rubric_version": RUBRIC_VERSION,
    }


# Routers are included if present so either workstream can land first.
try:
    from app.scoring.router import router as scoring_router

    app.include_router(scoring_router)
except ImportError:  # pragma: no cover
    pass

try:
    from app.agent.router import router as agent_router

    app.include_router(agent_router)
except ImportError:  # pragma: no cover
    pass

# Public landing page (built from docs/site/). Included last; it adds no catch-all route.
try:
    from app.site.router import router as site_router

    app.include_router(site_router)
except ImportError:  # pragma: no cover
    pass
