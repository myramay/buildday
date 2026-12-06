"""The public landing page is served at / without shadowing any API route."""
from __future__ import annotations

import re

from fastapi.testclient import TestClient

from app.main import app
from app.site.router import ASSETS_DIR

client = TestClient(app)


def test_index_is_html():
    r = client.get("/")
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("text/html")
    assert '<div id="root">' in r.text
    assert "Constellate" in r.text


def test_built_assets_and_public_files_are_served():
    html = client.get("/").text
    refs = re.findall(r'(?:src|href)="(/assets/[^"]+)"', html)
    assert refs, "index.html should reference hashed bundles under /assets/"
    for ref in refs:
        r = client.get(ref)
        assert r.status_code == 200, ref
        assert "immutable" in r.headers["cache-control"]
    assert client.get("/favicon.svg").status_code == 200
    img = client.get("/agent-draft-SYN-0003.png")
    assert img.status_code == 200 and img.headers["content-type"] == "image/png"


def test_no_path_traversal_or_unknown_files():
    assert client.get("/assets/..%2Findex.html").status_code == 404
    assert client.get("/assets/does-not-exist.js").status_code == 404
    assert client.get("/nope.html").status_code == 404
    assert ASSETS_DIR.is_dir()


def test_existing_api_routes_still_work():
    h = client.get("/healthz")
    assert h.status_code == 200 and h.json()["status"] == "ok"
    # /score and the A2A / action endpoints are POST-only: a GET must still be 405 (route exists),
    # never swallowed by the site.
    for path in ("/score", "/a2a/json-rpc", "/forge/actions/score-work-item"):
        assert client.get(path).status_code == 405, path
    # /rubric is still the scoring router's (secret-protected) route, not a static file.
    assert client.get("/rubric").headers["content-type"].startswith("application/json")
