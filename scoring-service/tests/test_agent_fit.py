"""FIT verification tests with a locally generated RSA key and an injected JWKS."""
from __future__ import annotations

import asyncio
import json
import time

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.agent.fit import FitError, FitVerifier
from app.agent.router import router, set_service
from app.agent.service import AgentService
from app.agent.task_store import TaskStore

APP_ARI = "ari:cloud:ecosystem::app/1884e717-0ad0-4744-b067-49d3ada0f142"
KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
OTHER_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)


def jwks_for(key, kid="test-key"):
    jwk = json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(key.public_key()))
    jwk.update({"kid": kid, "use": "sig", "alg": "RS256"})
    return {"keys": [jwk]}


def token(claims=None, key=KEY, kid="test-key"):
    now = int(time.time())
    base = {"aud": APP_ARI, "iss": "forge/invocation-token", "iat": now, "nbf": now, "exp": now + 60,
            "app": {"id": APP_ARI, "apiBaseUrl": "https://api.atlassian.com/ex/jira/cloud-1"},
            "context": {"cloudId": "cloud-1", "siteUrl": "https://x.atlassian.net"}, "principal": "557058:u"}
    base.update(claims or {})
    return jwt.encode(base, key, algorithm="RS256", headers={"kid": kid})


def verifier(fetches=None):
    async def fetch():
        if fetches is not None:
            fetches.append(1)
        return jwks_for(KEY)

    return FitVerifier(audience=APP_ARI, jwks_fetcher=fetch)


def run(coro):
    return asyncio.run(coro)


def test_valid_token_and_claims():
    v = verifier()
    claims = run(v.verify(f"Bearer {token()}"))
    assert claims["context"]["cloudId"] == "cloud-1"


def test_bare_app_id_audience_normalised():
    v = FitVerifier(audience="1884e717-0ad0-4744-b067-49d3ada0f142")
    assert v.audience == APP_ARI


@pytest.mark.parametrize("claims,msg", [
    ({"aud": "ari:cloud:ecosystem::app/someone-else"}, "audience"),
    ({"exp": int(time.time()) - 120}, "expired"),
    ({"iss": "evil"}, "issuer"),
])
def test_rejects_bad_claims(claims, msg):
    with pytest.raises(FitError, match=msg):
        run(verifier().verify(f"Bearer {token(claims)}"))


def test_rejects_wrong_signature_and_unknown_kid_and_missing():
    v = verifier()
    with pytest.raises(FitError):
        run(v.verify(f"Bearer {token(key=OTHER_KEY)}"))
    with pytest.raises(FitError, match="key"):
        run(v.verify(f"Bearer {token(kid='unknown')}"))
    with pytest.raises(FitError):
        run(v.verify(None))
    with pytest.raises(FitError):
        run(v.verify("Bearer not.a.jwt"))
    hs = jwt.encode({"aud": APP_ARI}, "secret-secret-secret-secret-1234", algorithm="HS256", headers={"kid": "test-key"})
    with pytest.raises(FitError, match="algorithm"):
        run(v.verify(f"Bearer {hs}"))


def test_jwks_cached():
    fetches = []
    v = verifier(fetches)

    async def twice():
        await v.verify(f"Bearer {token()}")
        await v.verify(f"Bearer {token()}")

    run(twice())
    assert len(fetches) == 1


def test_endpoint_returns_401_for_bad_fit(tmp_path):
    svc = AgentService(store=TaskStore(str(tmp_path)), verifier=verifier())
    set_service(svc)
    app = FastAPI()
    app.include_router(router)
    try:
        with TestClient(app) as client:
            body = {"jsonrpc": "2.0", "id": 1, "method": "GetTask", "params": {"id": "x"}}
            r = client.post("/a2a/json-rpc", json=body,
                            headers={"authorization": f"Bearer {token({'aud': 'ari:cloud:ecosystem::app/other'})}"})
            assert r.status_code == 401
            r = client.post("/a2a/json-rpc", json=body)
            assert r.status_code == 401
            r = client.post("/forge/actions/score-work-item", json={"issueKey": "CNST-1"})
            assert r.status_code == 401
            r = client.post("/a2a/json-rpc", json=body, headers={"authorization": f"Bearer {token()}"})
            assert r.status_code == 200 and r.json()["error"]["code"] == -32001
    finally:
        set_service(None)
