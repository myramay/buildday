"""Tests for the CV draft-scoring engine and the /score + /rubric routes."""
import base64
import io
import json
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.config import settings
from app.contracts import MAX_TOTAL, RUBRIC_VERSION, SCORE_VALUES, SYNTHETIC_NOTICE
from app.scoring.engine import BadImage, score_image
from synth.generate import generate_drawing

ROOT = Path(__file__).resolve().parents[1]
FLAG_CODES = {"LOW_CONTRAST", "ROTATED_PAGE", "PARTIAL_FIGURE", "NO_FIGURE_FOUND", "LOW_RESOLUTION",
              "ELEMENT_LOW_CONFIDENCE"}
SECRET = "test-secret-123"


def _png(arr: np.ndarray) -> bytes:
    buf = io.BytesIO()
    Image.fromarray(arr).save(buf, format="PNG")
    return buf.getvalue()


def _assert_schema(res: dict, w: int, h: int):
    assert set(res) == {"rubric_version", "figure", "per_element", "total_score", "max_total",
                        "overall_confidence", "flags", "annotated_image", "processing_ms", "synthetic_notice",
                        "image_size", "model"}
    assert res["image_size"] == [w, h]
    assert res["model"]["kind"] in ("rules", "learned")
    assert res["rubric_version"] == RUBRIC_VERSION
    assert res["max_total"] == MAX_TOTAL
    assert res["synthetic_notice"] == SYNTHETIC_NOTICE
    assert isinstance(res["processing_ms"], int)
    assert 0 <= res["overall_confidence"] <= 1
    els = res["per_element"]
    assert [e["element_id"] for e in els] == [f"E{i:02d}" for i in range(1, 19)]
    rubric = json.loads((ROOT / "rubric.json").read_text())
    assert [e["name"] for e in els] == [e["name"] for e in rubric["elements"]]
    for e in els:
        assert e["score"] in SCORE_VALUES
        assert e["max"] == 2
        assert 0 <= e["confidence"] <= 1
        assert len(e["bbox"]) == 4 and all(isinstance(v, int) for v in e["bbox"])
        x, y, bw, bh = e["bbox"]
        assert 0 <= x <= w and 0 <= y <= h and bw >= 0 and bh >= 0
        assert x + bw <= w and y + bh <= h
        assert isinstance(e["note"], str) and e["note"]
    assert res["total_score"] == sum(e["score"] for e in els)
    for f in res["flags"]:
        assert f["code"] in FLAG_CODES
        assert f["severity"] in ("warning", "info")
        if f["code"] == "ELEMENT_LOW_CONFIDENCE":
            assert f["severity"] == "info" and f["element_ids"]
    png = base64.b64decode(res["annotated_image"])
    assert png[:8] == b"\x89PNG\r\n\x1a\n"
    text = json.dumps(res).lower()
    assert ("diag" + "nos") not in text  # banned wording (CLAUDE.md); split so this file stays clean


@pytest.fixture(scope="module")
def complete_drawing():
    return generate_drawing(7, "complete")


def test_complete_drawing_scores_high_and_matches_schema(complete_drawing):
    png, gt = complete_drawing
    w, h = Image.open(io.BytesIO(png)).size
    res = score_image(png)
    _assert_schema(res, w, h)
    assert res["total_score"] >= 28, res["total_score"]
    assert abs(res["total_score"] - gt["total_score"]) <= 5
    assert not any(f["code"] == "NO_FIGURE_FOUND" for f in res["flags"])


def test_empty_page_gets_no_figure_found():
    page = np.full((700, 800), 242, np.uint8)
    page += np.random.default_rng(0).integers(0, 4, page.shape, dtype=np.uint8)
    res = score_image(_png(page))
    _assert_schema(res, 800, 700)
    assert any(f["code"] == "NO_FIGURE_FOUND" for f in res["flags"])
    assert res["total_score"] <= 4


def test_sparse_drawing_scores_lower_than_complete(complete_drawing):
    png_sparse, gt = generate_drawing(11, "sparse")
    assert score_image(png_sparse)["total_score"] < score_image(complete_drawing[0])["total_score"]


def test_rgba_and_jpeg_inputs(complete_drawing):
    img = Image.open(io.BytesIO(complete_drawing[0])).convert("RGBA")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    assert score_image(buf.getvalue())["total_score"] >= 24
    buf = io.BytesIO()
    img.convert("RGB").save(buf, format="JPEG", quality=85)
    assert score_image(buf.getvalue())["total_score"] >= 24


def test_bad_image_raises():
    with pytest.raises(BadImage):
        score_image(b"not an image")
    with pytest.raises(BadImage):
        score_image(b"")


def test_generator_is_deterministic():
    a = generate_drawing(3, "typical")
    b = generate_drawing(3, "typical")
    assert a[0] == b[0] and a[1] == b[1]
    assert len(a[1]["per_element"]) == 18


# ------------------------------------------------------------------ router
@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr(settings, "shared_secret", SECRET)
    monkeypatch.delenv("ALLOW_INSECURE_LOCAL", raising=False)
    from app.main import app
    return TestClient(app)


def test_rubric_requires_secret(client):
    assert client.get("/rubric").status_code == 401
    r = client.get("/rubric", headers={"X-Constellate-Secret": "wrong"})
    assert r.status_code == 401 and r.json()["error"]["code"] == "UNAUTHORIZED"
    r = client.get("/rubric", headers={"X-Constellate-Secret": SECRET})
    assert r.status_code == 200
    body = r.json()
    assert body["version"] == RUBRIC_VERSION and len(body["elements"]) == 18


def test_score_multipart_and_json(client, complete_drawing):
    png = complete_drawing[0]
    r = client.post("/score", files={"image": ("d.png", png, "image/png")})
    assert r.status_code == 401
    hdr = {"X-Constellate-Secret": SECRET}
    r = client.post("/score", files={"image": ("d.png", png, "image/png")}, headers=hdr)
    assert r.status_code == 200, r.text
    assert len(r.json()["per_element"]) == 18
    r2 = client.post("/score", json={"image_base64": base64.b64encode(png).decode(), "case_ref": "CNST-1"},
                     headers=hdr)
    assert r2.status_code == 200
    assert r2.json()["total_score"] == r.json()["total_score"]


def test_score_bad_inputs(client):
    hdr = {"X-Constellate-Secret": SECRET}
    r = client.post("/score", json={"image_base64": base64.b64encode(b"hello").decode()}, headers=hdr)
    assert r.status_code == 400 and r.json()["error"]["code"] == "BAD_IMAGE"
    r = client.post("/score", json={}, headers=hdr)
    assert r.status_code == 400 and r.json()["error"]["code"] == "BAD_IMAGE"
    r = client.post("/score", files={"other": ("x.png", b"123", "image/png")}, headers=hdr)
    assert r.status_code == 400


def test_unconfigured_secret_rejects_unless_insecure_local(monkeypatch):
    monkeypatch.setattr(settings, "shared_secret", "")
    monkeypatch.delenv("SCORING_SHARED_SECRET", raising=False)
    monkeypatch.delenv("ALLOW_INSECURE_LOCAL", raising=False)
    from app.main import app
    c = TestClient(app)
    r = c.get("/rubric")
    assert r.status_code == 503
    monkeypatch.setenv("ALLOW_INSECURE_LOCAL", "1")
    assert c.get("/rubric").status_code == 200


def test_healthz_public():
    from app.main import app
    assert TestClient(app).get("/healthz").json()["status"] == "ok"
