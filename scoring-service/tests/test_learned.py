"""Learned scoring layer: fitting, learning from clinician reviews, engine and endpoint wiring."""
from __future__ import annotations

import json

import jwt
import numpy as np
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.agent.fit import FitVerifier
from app.agent.router import router, set_service
from app.agent.service import AgentService
from app.agent.task_store import TaskStore
from app.config import settings
from app.scoring import learned, model_store

RNG = np.random.default_rng(7)


def _meas(**kw):
    m = {k: float(RNG.uniform(0.3, 1.0)) for k in learned.MEASUREMENTS}
    m.update(disp=float(RNG.uniform(0, 0.15)), anchored=1.0, not_found=0.0)
    m.update(kw)
    return m


def _base_model():
    """A small 'pre-trained' model that has learned to copy the rule score."""
    X, y = [], []
    for _ in range(1500):
        eid = learned.ELEMENT_IDS[RNG.integers(18)]
        rs = learned.CLASSES[RNG.integers(4)]
        X.append(learned.feature_vector(eid, _meas(), rs))
        y.append(learned.class_index(rs))
    params = learned.fit(np.array(X), np.array(y), iters=600)
    return learned.make_model(params, model_id="base-test", source="pretrained-synthetic", trained_on={})


BASE = _base_model()


def _clinic_examples(n_drawings: int):
    """A clinic convention the rules don't follow: E15 scored 1 by the rules is a 2 for this clinic."""
    ex = []
    for g in range(n_drawings):
        for eid in learned.ELEMENT_IDS:
            rs = 1 if eid == "E15" else 2
            final = 2 if eid == "E15" else rs
            ex.append({"element_id": eid, "measurements": _meas(), "rule_score": rs, "final_score": final,
                       "group": f"CNST-{g}"})
    return ex


def test_fit_copies_rule_score_and_model_is_valid():
    assert learned.valid_model(BASE)
    s, p = learned.predict(BASE, "E03", _meas(), 0.5)
    assert s == 0.5 and 0 < p <= 1


def test_learn_adapts_to_a_clinic_convention_and_switches_on():
    model, report = learned.learn(_clinic_examples(30), BASE)
    assert report["activate"] is True, report
    acc = report["heldout_agreement"]
    assert acc["retrained"] > acc["rules"]
    assert report["per_element"]["E15"]["retrained"] > report["per_element"]["E15"]["rules"]
    assert learned.valid_model(model)
    assert learned.predict(model, "E15", _meas(), 1)[0] == 2      # learned the convention
    assert learned.predict(model, "E03", _meas(), 2)[0] == 2      # left the rest alone


def test_learn_needs_enough_reviews_before_switching():
    model, report = learned.learn(_clinic_examples(3), BASE)
    assert report["activate"] is False
    assert "at least" in report["reason"]


def test_learn_ignores_malformed_examples():
    model, report = learned.learn([{"element_id": "E99"}, {"foo": 1}, "x"], BASE)
    assert model is None and report["elements"] == 0


def test_engine_reports_rule_score_measurements_and_model(monkeypatch):
    from app.scoring import engine
    from synth.generate import generate_drawing
    png, _ = generate_drawing(4242, "typical")
    rules = engine.score_image(png, model=None)
    assert rules["model"]["kind"] == "rules"
    for p in rules["per_element"]:
        assert p["score"] == p["rule_score"] and p["scored_by"] == "rules"
        assert set(p["measurements"]) == set(learned.MEASUREMENTS)
    assert rules["image_size"] and len(rules["image_size"]) == 2
    # a model that always says 2 overrides the rules
    always2 = dict(BASE, b=[-50, -50, -50, 50])
    out = engine.score_image(png, model=always2)
    assert out["model"]["kind"] == "learned"
    assert all(p["score"] == 2 and p["scored_by"] == "learned" for p in out["per_element"])
    assert out["total_score"] == 36


# ------------------------------------------------------------------ endpoints
def _client(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "data_dir", str(tmp_path))
    model_store.clear_cache()
    monkeypatch.setattr(learned, "default_model", lambda: BASE)
    svc = AgentService(store=TaskStore(str(tmp_path / "tasks")),
                       verifier=FitVerifier(audience="test", skip_verification=True))
    set_service(svc)
    app = FastAPI()
    app.include_router(router)
    return TestClient(app)


def _headers(cloud="cloud-1", env="env-a"):
    tok = jwt.encode({"app": {"id": "ari:cloud:ecosystem::app/test", "environment": {"id": env}},
                      "context": {"cloudId": cloud}}, "x" * 32, algorithm="HS256")
    return {"authorization": f"Bearer {tok}"}


@pytest.fixture(autouse=True)
def _reset():
    yield
    set_service(None)
    model_store.clear_cache()


def test_train_endpoint_activates_and_scopes_model_per_installation(tmp_path, monkeypatch):
    c = _client(tmp_path, monkeypatch)
    r = c.post("/forge/learning/train", headers=_headers(), json={"examples": _clinic_examples(30)})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["report"]["activate"] is True and body["model"]["id"].startswith("clinic-")
    assert body["active"]["id"] == body["model"]["id"]
    # the agent will use it for this site + environment only
    assert model_store.model_arg("cloud-1:env-a")["id"] == body["model"]["id"]
    assert model_store.model_arg("cloud-1:env-b") == "default"
    other = c.post("/forge/learning/sync", headers=_headers(env="env-b"), json={}).json()
    assert other["active"]["id"] == "base-test"


def test_sync_sets_mode_and_survives_a_cache_flush(tmp_path, monkeypatch):
    c = _client(tmp_path, monkeypatch)
    r = c.post("/forge/learning/sync", headers=_headers(), json={"mode": "rules"})
    assert r.json()["active"]["kind"] == "rules"
    assert model_store.model_arg("cloud-1:env-a") is None
    model_store.clear_cache()  # persisted in DATA_DIR
    assert model_store.model_arg("cloud-1:env-a") is None
    bad = c.post("/forge/learning/sync", headers=_headers(), json={"mode": "learned", "model": {"W": 1}})
    assert bad.status_code == 400


def test_learning_endpoints_require_a_fit(tmp_path, monkeypatch):
    _client(tmp_path, monkeypatch)
    svc = AgentService(store=TaskStore(str(tmp_path / "t2")), verifier=FitVerifier(audience="test"))
    set_service(svc)
    app = FastAPI()
    app.include_router(router)
    r = TestClient(app).post("/forge/learning/train", json={"examples": []})
    assert r.status_code == 401
