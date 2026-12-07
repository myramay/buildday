"""Agent tests: A2A JSON-RPC lifecycle + pipeline against a mock Jira (httpx.MockTransport).

FIT verification is skipped here (verifier.skip_verification=True); see test_agent_fit.py.
"""
from __future__ import annotations

import json
import time

import httpx
import jwt
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.agent import mock_scorer
from app.agent.fit import FitVerifier
from app.agent.router import router, set_service
from app.agent.service import AgentService
from app.agent.task_store import TaskStore

API = "https://jira.test/ex/jira/cloud-1"
SITE = "https://constellate-demo.atlassian.net"
PNG = b"\x89PNG\r\n\x1a\n" + b"drawing-bytes" * 10


class FakeJira:
    def __init__(self, attachments=None, transitions=None, fields=None, fail=None):
        self.calls: list[tuple[str, str, object]] = []
        self.attachments = attachments if attachments is not None else [
            {"id": "100", "filename": "drawing-old.png", "mimeType": "image/png", "created": "2026-12-01T10:00:00.000+0000"},
            {"id": "101", "filename": "drawing.png", "mimeType": "image/png", "created": "2026-12-02T10:00:00.000+0000"},
            {"id": "102", "filename": "constellate-annotated-run_x.png", "mimeType": "image/png", "created": "2026-12-03T10:00:00.000+0000"},
            {"id": "103", "filename": "notes.pdf", "mimeType": "application/pdf", "created": "2026-12-04T10:00:00.000+0000"},
        ]
        self.transitions = transitions if transitions is not None else [
            {"id": "11", "name": "Start", "to": {"name": "In Progress"}},
            {"id": "31", "name": "Send to review", "to": {"name": "Needs Clinician Review"}},
        ]
        self.fields = fields if fields is not None else [
            {"id": "customfield_10050", "name": "Constellate Draft Score"},
            {"id": "customfield_10051", "name": "Constellate Agent Confidence"},
        ]
        self.fail = fail or {}

    def handler(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path.replace("/ex/jira/cloud-1", "")
        body = None
        if request.method in ("POST", "PUT"):
            ctype = request.headers.get("content-type", "")
            body = json.loads(request.content) if "json" in ctype else request.content
        self.calls.append((request.method, path, body))
        assert request.headers["authorization"].startswith("Bearer ")
        for (m, p), status in self.fail.items():
            if m == request.method and p in path:
                return httpx.Response(status, json={"errorMessages": ["nope"]})
        if request.method == "GET" and path.startswith("/rest/api/3/issue/") and path.count("/") == 5:
            return httpx.Response(200, json={"id": "10045", "key": "CNST-12", "fields": {
                "summary": "Score: Complex Figure — SYN-0007", "attachment": self.attachments, "labels": ["synthetic"]}})
        if request.method == "GET" and path.startswith("/rest/api/3/attachment/content/"):
            assert request.url.params.get("redirect") == "false"
            return httpx.Response(200, content=PNG)
        if request.method == "POST" and path.endswith("/attachments"):
            assert request.headers.get("x-atlassian-token") == "no-check"
            assert request.headers["authorization"] == "Bearer sys-token"  # writes use the system token
            return httpx.Response(200, json=[{"id": "200", "filename": "constellate-annotated.png"}])
        if request.method == "PUT" and "/properties/" in path:
            return httpx.Response(200)
        if request.method == "GET" and path == "/rest/api/3/field":
            return httpx.Response(200, json=self.fields)
        if request.method == "PUT" and path.startswith("/rest/api/3/app/field/"):
            return httpx.Response(204)
        if request.method == "GET" and path.endswith("/transitions"):
            return httpx.Response(200, json={"transitions": self.transitions})
        if request.method == "POST" and path.endswith("/transitions"):
            return httpx.Response(204)
        if request.method == "POST" and path.endswith("/comment"):
            return httpx.Response(201, json={"id": "5000"})
        if request.method == "PUT" and path == "/rest/api/3/issue/CNST-12":
            return httpx.Response(204)
        return httpx.Response(404, json={"errorMessages": [f"unexpected {request.method} {path}"]})

    def find(self, method, fragment):
        return [c for c in self.calls if c[0] == method and fragment in c[1]]

    def comments(self):
        return [json.dumps(c[2], ensure_ascii=False) for c in self.find("POST", "/comment")]


def fit_token(claims=None) -> str:
    base = {"app": {"apiBaseUrl": API, "id": "ari:cloud:ecosystem::app/test"},
            "context": {"cloudId": "cloud-1", "siteUrl": SITE}, "principal": "557058:user"}
    base.update(claims or {})
    return jwt.encode(base, "x" * 32, algorithm="HS256")  # unsigned use: verification skipped in these tests


def headers(user=True, system=True):
    h = {"authorization": f"Bearer {fit_token()}", "a2a-version": "1.0"}
    if user:
        h["x-forge-oauth-user"] = "user-token"
    if system:
        h["x-forge-oauth-system"] = "sys-token"
    return h


def make_client(tmp_path, fake: FakeJira, scorer=None, budget=45.0):
    svc = AgentService(
        store=TaskStore(str(tmp_path / "data")),
        verifier=FitVerifier(audience="test", skip_verification=True),
        jira_transport=httpx.MockTransport(fake.handler),
        scorer_resolver=(lambda: scorer) if scorer else (lambda: mock_scorer.score_image),
        action_budget_s=budget,
    )
    set_service(svc)
    app = FastAPI()
    app.include_router(router)
    return TestClient(app), svc


def send(client, data, text="Please score this", context_id=None, task_id=None, req_id="1"):
    message = {"messageId": "m-1", "role": "ROLE_USER", "parts": [{"text": text}, {"data": data}]}
    if context_id:
        message["contextId"] = context_id
    if task_id:
        message["taskId"] = task_id
    r = client.post("/a2a/json-rpc", headers=headers(),
                    json={"jsonrpc": "2.0", "id": req_id, "method": "SendMessage", "params": {"message": message}})
    assert r.status_code == 200, r.text
    return r.json()


def get_task(client, task_id):
    r = client.post("/a2a/json-rpc", headers=headers(),
                    json={"jsonrpc": "2.0", "id": "g", "method": "GetTask", "params": {"id": task_id}})
    assert r.status_code == 200
    return r.json()


def poll_until_done(client, task_id, timeout=10):
    deadline = time.time() + timeout
    while time.time() < deadline:
        body = get_task(client, task_id)
        if body["result"]["status"]["state"] not in ("TASK_STATE_WORKING", "TASK_STATE_SUBMITTED"):
            return body["result"]
        time.sleep(0.05)
    raise AssertionError("task did not finish")


ASSIGN = {"userAccountId": "22222", "agentAccountId": "11111", "invocationType": "ISSUE_ASSIGNMENT",
          "issue": {"id": "10045", "fields": {"key": "CNST-12", "summary": "Score: Complex Figure — SYN-0007"}}}


@pytest.fixture(autouse=True)
def _reset():
    yield
    set_service(None)


def test_assignment_completes_full_pipeline(tmp_path):
    fake = FakeJira()
    client, _ = make_client(tmp_path, fake)
    with client:
        body = send(client, ASSIGN)
        task = body["result"]["task"]
        assert body["jsonrpc"] == "2.0" and body["id"] == "1"
        assert task["status"]["state"] == "TASK_STATE_WORKING"
        assert "Scoring CNST-12" in task["status"]["message"]["parts"][0]["text"]
        assert task["status"]["message"]["role"] == "ROLE_AGENT"
        assert task["status"]["message"]["taskId"] == task["id"]
        assert task["contextId"]

        done = poll_until_done(client, task["id"])
    assert done["status"]["state"] == "TASK_STATE_COMPLETED", done
    summary = done["status"]["message"]["parts"][0]["text"]
    assert "draft score" in summary and "| Element |" in summary and "Synthetic data" in summary
    assert "Needs Clinician Review" in summary

    # newest non-annotated image chosen
    assert fake.find("GET", "/attachment/content/101")
    # annotated upload
    assert fake.find("POST", "/issue/CNST-12/attachments")
    # property
    props = fake.find("PUT", "/properties/constellate.draftScore")
    assert len(props) == 1
    draft = props[0][2]
    assert draft["schema"] == 1 and draft["source"] == "agent" and draft["synthetic"] is True
    assert draft["sourceAttachmentId"] == "101" and draft["annotatedAttachmentId"] == "200"
    assert draft["invocationType"] == "ISSUE_ASSIGNMENT" and draft["runId"].startswith("run_")
    assert "annotated_image" not in draft["score"] and len(draft["score"]["per_element"]) == 18
    assert draft["warnings"] == []
    # no custom-field step (the app ships no jira:customField module)
    assert not fake.find("GET", "/rest/api/3/field") and not fake.find("PUT", "/app/field/")
    # transition to Needs Clinician Review (id 31)
    assert fake.find("POST", "/transitions")[0][2] == {"transition": {"id": "31"}}
    # comment
    comments = fake.comments()
    assert len(comments) == 1
    c = comments[0]
    assert "Synthetic data" in c and "Constellate Scoring Agent — draft score" in c
    assert '"panelType": "note"' in c and '"type": "table"' in c
    assert f"{SITE}/rest/api/3/attachment/content/200" in c
    assert "Open the Constellate Review panel" in c and "rubric ccf-1.0 · run run_" in c
    assert "diagnos" not in c.lower()
    # labels
    label_put = fake.find("PUT", "/rest/api/3/issue/CNST-12")[-1][2]
    assert label_put == {"update": {"labels": [{"add": "constellate-drafted"}]}}


def test_no_transition_adds_needs_review_label(tmp_path):
    fake = FakeJira(transitions=[{"id": "11", "name": "Start", "to": {"name": "In Progress"}}], fields=[])
    client, _ = make_client(tmp_path, fake)
    with client:
        task = send(client, ASSIGN)["result"]["task"]
        done = poll_until_done(client, task["id"])
    assert done["status"]["state"] == "TASK_STATE_COMPLETED"
    assert not fake.find("POST", "/transitions")
    labels = fake.find("PUT", "/rest/api/3/issue/CNST-12")[-1][2]["update"]["labels"]
    assert {"add": "constellate-needs-review"} in labels and {"add": "constellate-drafted"} in labels
    assert "constellate-needs-review" in fake.comments()[0]
    draft = fake.find("PUT", "/properties/")[0][2]
    assert not any("Custom field" in w for w in draft["warnings"])
    assert "Custom field" not in fake.comments()[0]


def test_review_fallback_status(tmp_path):
    fake = FakeJira(transitions=[{"id": "41", "name": "Review it", "to": {"name": "In Review"}}])
    client, _ = make_client(tmp_path, fake)
    with client:
        done = poll_until_done(client, send(client, ASSIGN)["result"]["task"]["id"])
    assert done["status"]["state"] == "TASK_STATE_COMPLETED"
    assert fake.find("POST", "/transitions")[0][2] == {"transition": {"id": "41"}}


def test_no_attachment_input_required_with_comment(tmp_path):
    fake = FakeJira(attachments=[{"id": "1", "filename": "constellate-annotated-a.png", "mimeType": "image/png"}])
    client, _ = make_client(tmp_path, fake)
    with client:
        task = send(client, ASSIGN)["result"]["task"]
        done = poll_until_done(client, task["id"])
        assert done["status"]["state"] == "TASK_STATE_INPUT_REQUIRED"
        assert "couldn't find a drawing" in done["status"]["message"]["parts"][0]["text"]
        comments = fake.comments()
        assert len(comments) == 1 and "drawing needed" in comments[0] and "Synthetic data" in comments[0]
        assert not fake.find("PUT", "/properties/")

        # The user attaches a drawing and replies on the same task: the pipeline re-runs.
        fake.attachments = FakeJira().attachments
        again = send(client, {}, text="attached it", context_id=task["contextId"], task_id=task["id"])
        assert again["result"]["task"]["id"] == task["id"]
        assert again["result"]["task"]["status"]["state"] == "TASK_STATE_WORKING"
        done = poll_until_done(client, task["id"])
    assert done["status"]["state"] == "TASK_STATE_COMPLETED"


def test_scorer_error_fails_with_comment(tmp_path):
    def broken(_b):
        raise ValueError("BAD_IMAGE: could not decode image")

    fake = FakeJira()
    client, _ = make_client(tmp_path, fake, scorer=broken)
    with client:
        done = poll_until_done(client, send(client, ASSIGN)["result"]["task"]["id"])
    assert done["status"]["state"] == "TASK_STATE_FAILED"
    text = done["status"]["message"]["parts"][0]["text"]
    assert "BAD_IMAGE" in text and "posted a comment" in text
    comments = fake.comments()
    assert len(comments) == 1 and "could not score the drawing" in comments[0] and "Synthetic data" in comments[0]
    assert not fake.find("PUT", "/properties/")
    assert not fake.find("POST", "/transitions")


def test_scorer_unavailable_fails_with_comment(tmp_path):
    from app.agent.scorer import ScorerUnavailable

    def resolver():
        raise ScorerUnavailable("The scoring engine is not available on this service.")

    fake = FakeJira()
    svc_client, svc = make_client(tmp_path, fake)
    svc.scorer_resolver = resolver
    with svc_client:
        done = poll_until_done(svc_client, send(svc_client, ASSIGN)["result"]["task"]["id"])
    assert done["status"]["state"] == "TASK_STATE_FAILED"
    assert "scoring failed" in fake.comments()[0]


def test_jira_auth_error_fails_with_explanation(tmp_path):
    fake = FakeJira(fail={("PUT", "/properties/"): 403})
    client, _ = make_client(tmp_path, fake)
    with client:
        done = poll_until_done(client, send(client, ASSIGN)["result"]["task"]["id"])
    assert done["status"]["state"] == "TASK_STATE_FAILED"
    assert "HTTP 403" in done["status"]["message"]["parts"][0]["text"]
    assert "could not finish" in fake.comments()[0]


def test_cancel_task(tmp_path):
    import threading

    gate = threading.Event()

    def slow(b):
        gate.wait(5)
        return mock_scorer.score_image(b)

    fake = FakeJira()
    client, svc = make_client(tmp_path, fake, scorer=slow)
    with client:
        task = send(client, ASSIGN)["result"]["task"]
        time.sleep(0.2)
        r = client.post("/a2a/json-rpc", headers=headers(),
                        json={"jsonrpc": "2.0", "id": "c", "method": "CancelTask", "params": {"id": task["id"]}})
        assert r.json()["result"]["status"]["state"] == "TASK_STATE_CANCELED"
        gate.set()
        time.sleep(0.5)
        assert get_task(client, task["id"])["result"]["status"]["state"] == "TASK_STATE_CANCELED"
        # second cancel on a terminal task -> TaskNotCancelable
        r = client.post("/a2a/json-rpc", headers=headers(),
                        json={"jsonrpc": "2.0", "id": "c2", "method": "CancelTask", "params": {"id": task["id"]}})
        assert r.json()["error"]["code"] == -32002
    assert not fake.find("PUT", "/properties/")
    assert not fake.comments()


def test_get_and_cancel_task_from_another_site_is_not_found(tmp_path):
    fake = FakeJira()
    client, _ = make_client(tmp_path, fake)
    other = {**headers(), "authorization": "Bearer " + fit_token(
        {"app": {"apiBaseUrl": "https://jira.test/ex/jira/cloud-2", "id": "ari:cloud:ecosystem::app/test"},
         "context": {"cloudId": "cloud-2", "siteUrl": "https://other.test"}})}
    with client:
        task = send(client, ASSIGN)["result"]["task"]
        poll_until_done(client, task["id"])
        for method in ("GetTask", "CancelTask"):
            r = client.post("/a2a/json-rpc", headers=other,
                            json={"jsonrpc": "2.0", "id": "x", "method": method, "params": {"id": task["id"]}})
            assert r.json()["error"]["code"] == -32001, r.json()
        # same site still sees it
        assert get_task(client, task["id"])["result"]["id"] == task["id"]


def test_help_for_chat_and_errors(tmp_path):
    client, _ = make_client(tmp_path, FakeJira())
    with client:
        body = send(client, {"userAccountId": "1"}, text="hello")
        assert body["result"]["task"]["status"]["state"] == "TASK_STATE_COMPLETED"
        assert "How to use me" in body["result"]["task"]["status"]["message"]["parts"][0]["text"]

        r = client.post("/a2a/json-rpc", headers=headers(),
                        json={"jsonrpc": "2.0", "id": 3, "method": "UnknownMethod", "params": {}})
        assert r.json() == {"jsonrpc": "2.0", "id": 3, "error": {"code": -32601, "message": "Invalid method."}}
        r = client.post("/a2a/json-rpc", headers=headers(), json={"jsonrpc": "2.0", "id": 4, "method": "GetTask",
                                                                   "params": {"id": "nope"}})
        assert r.json()["error"]["code"] == -32001
        r = client.post("/a2a/json-rpc", headers=headers(), json={"jsonrpc": "2.0", "id": 5, "method": "SendMessage",
                                                                   "params": {}})
        assert r.json()["error"]["code"] == -32602
        r = client.post("/a2a/json-rpc", headers=headers(), content=b"not json")
        assert r.status_code == 400 and r.json()["error"]["code"] == -32700
        r = client.post("/a2a/json-rpc", headers=headers(), json={"jsonrpc": "2.0", "id": 6,
                                                                   "method": "SendStreamingMessage", "params": {}})
        assert r.json()["error"]["code"] == -32004


def test_chat_score_command(tmp_path):
    fake = FakeJira()
    client, _ = make_client(tmp_path, fake)
    with client:
        task = send(client, {"userAccountId": "1"}, text="Please score CNST-12")["result"]["task"]
        assert task["status"]["state"] == "TASK_STATE_WORKING"
        assert poll_until_done(client, task["id"])["status"]["state"] == "TASK_STATE_COMPLETED"


def test_missing_tokens_auth_required(tmp_path):
    client, _ = make_client(tmp_path, FakeJira())
    with client:
        message = {"messageId": "m", "role": "ROLE_USER", "parts": [{"data": ASSIGN}]}
        r = client.post("/a2a/json-rpc", headers=headers(user=False, system=False),
                        json={"jsonrpc": "2.0", "id": 1, "method": "SendMessage", "params": {"message": message}})
    assert r.json()["result"]["task"]["status"]["state"] == "TASK_STATE_AUTH_REQUIRED"


def test_task_survives_restart(tmp_path):
    fake = FakeJira()
    client, _ = make_client(tmp_path, fake)
    with client:
        task_id = send(client, ASSIGN)["result"]["task"]["id"]
        poll_until_done(client, task_id)
    client2, _ = make_client(tmp_path, fake)  # new service, same data dir
    with client2:
        assert get_task(client2, task_id)["result"]["status"]["state"] == "TASK_STATE_COMPLETED"


def test_rovo_action_sync(tmp_path):
    fake = FakeJira()
    client, _ = make_client(tmp_path, fake)
    body = {"payload": {"issueKey": "cnst-99", "context": {"cloudId": "cloud-1", "moduleKey": "score-work-item",
                                                          "jira": {"issueKey": "CNST-12", "issueId": 10045}}}}
    with client:
        r = client.post("/forge/actions/score-work-item", headers=headers(), json=body)
    assert r.status_code == 200
    out = r.json()
    assert out["status"] == "completed" and out["issueKey"] == "CNST-12"
    assert out["maxTotal"] == 36 and out["synthetic"] is True
    assert fake.find("GET", "/rest/api/3/issue/CNST-12")


def test_rovo_action_started_when_slow(tmp_path):
    import threading

    gate = threading.Event()

    def slow(b):
        gate.wait(5)
        return mock_scorer.score_image(b)

    fake = FakeJira()
    client, svc = make_client(tmp_path, fake, scorer=slow, budget=0.2)
    with client:
        r = client.post("/forge/actions/score-work-item", headers=headers(), json={"issueKey": "CNST-12"})
        assert r.json()["status"] == "started"
        gate.set()
        deadline = time.time() + 5
        while not fake.comments() and time.time() < deadline:
            time.sleep(0.05)
    assert fake.comments(), "pipeline should finish in the background"


def test_rovo_action_needs_issue(tmp_path):
    client, _ = make_client(tmp_path, FakeJira())
    with client:
        r = client.post("/forge/actions/score-work-item", headers=headers(), json={"payload": {}})
    assert r.json()["status"] == "input_required"
