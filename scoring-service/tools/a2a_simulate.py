#!/usr/bin/env python
"""Drive a locally running scoring service the way Jira drives a rovo:agentConnector.

Sends an A2A 1.0 `SendMessage` (invocationType ISSUE_ASSIGNMENT by default), then polls
`GetTask` until the task leaves TASK_STATE_WORKING, and prints the final markdown.

Two modes:

1. Fully local (no Atlassian site): start a built-in fake Jira and point the service at it.

     # terminal 1 (service; FIT not verified, Jira calls go to the fake)
     cd scoring-service
     SKIP_FIT_VERIFICATION=1 JIRA_API_BASE_URL=http://127.0.0.1:8765 DATA_DIR=/tmp/constellate-sim \
       .venv/bin/uvicorn app.main:app --port 8000
     # terminal 2
     .venv/bin/python tools/a2a_simulate.py --fake-jira 8765 --image path/to/drawing.png

   Add MOCK_SCORER=1 to terminal 1 if the real engine (app.scoring.engine) is not present.

2. Against a real Jira site (service still in SKIP_FIT_VERIFICATION=1 mode): export an
   OAuth bearer token that can read/write the site as JIRA_TOKEN, and pass --cloud-id.
   The token is sent as both x-forge-oauth-system and x-forge-oauth-user.

Never use SKIP_FIT_VERIFICATION=1 on a publicly reachable deployment.
"""
from __future__ import annotations

import argparse
import base64
import json
import os
import sys
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import httpx


def unsigned_fit(api_base_url: str | None, cloud_id: str, site_url: str) -> str:
    """A FIT-shaped JWT with no signature (only accepted when SKIP_FIT_VERIFICATION=1)."""
    def b64(o):
        return base64.urlsafe_b64encode(json.dumps(o).encode()).rstrip(b"=").decode()

    now = int(time.time())
    claims = {"iss": "forge/invocation-token", "aud": "simulated", "iat": now, "exp": now + 600,
              "app": {"id": "simulated", **({"apiBaseUrl": api_base_url} if api_base_url else {})},
              "context": {"cloudId": cloud_id, "siteUrl": site_url}, "principal": "557058:simulated-user"}
    return f"{b64({'alg': 'none', 'typ': 'JWT'})}.{b64(claims)}."


# --- fake Jira -------------------------------------------------------------------
def start_fake_jira(port: int, image: bytes, key: str, issue_id: str) -> ThreadingHTTPServer:
    state = {"attachments": [{"id": "101", "filename": "drawing.png", "mimeType": "image/png",
                              "created": "2026-12-05T10:00:00.000+0000"}]}

    class H(BaseHTTPRequestHandler):
        def log_message(self, fmt, *args):  # quiet default logging
            pass

        def _send(self, code, body=None, raw=None, ctype="application/json"):
            data = raw if raw is not None else (json.dumps(body).encode() if body is not None else b"")
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def _body(self):
            n = int(self.headers.get("Content-Length") or 0)
            return self.rfile.read(n) if n else b""

        def do_GET(self):
            path = self.path.split("?")[0]
            print(f"  [fake jira] GET {path}")
            if path in (f"/rest/api/3/issue/{key}", f"/rest/api/3/issue/{issue_id}"):
                return self._send(200, {"id": issue_id, "key": key, "fields": {
                    "summary": f"Score: Complex Figure — SYN-0007", "attachment": state["attachments"],
                    "labels": ["synthetic", "constellate-score-cfig"], "status": {"name": "To Do"}}})
            if path.startswith("/rest/api/3/attachment/content/"):
                return self._send(200, raw=image, ctype="image/png")
            if path == "/rest/api/3/field":
                return self._send(200, [{"id": "customfield_10050", "name": "Constellate Draft Score"},
                                        {"id": "customfield_10051", "name": "Constellate Agent Confidence"}])
            if path.endswith("/transitions"):
                return self._send(200, {"transitions": [{"id": "31", "name": "Review",
                                                         "to": {"name": "Needs Clinician Review"}}]})
            return self._send(404, {"errorMessages": ["not found"]})

        def do_POST(self):
            path = self.path.split("?")[0]
            body = self._body()
            print(f"  [fake jira] POST {path} ({len(body)} bytes)")
            if path.endswith("/attachments"):
                return self._send(200, [{"id": "200", "filename": "constellate-annotated.png"}])
            if path.endswith("/comment"):
                doc = json.loads(body)
                texts = []

                def walk(n):
                    if isinstance(n, dict):
                        if n.get("type") == "text":
                            texts.append(n["text"])
                        for c in n.get("content", []):
                            walk(c)
                walk(doc.get("body"))
                print("  [fake jira] comment text:", " | ".join(texts)[:600])
                return self._send(201, {"id": "5000"})
            if path.endswith("/transitions"):
                return self._send(204)
            return self._send(404, {"errorMessages": ["not found"]})

        def do_PUT(self):
            path = self.path.split("?")[0]
            body = self._body()
            print(f"  [fake jira] PUT {path} ({len(body)} bytes)")
            return self._send(204)

    server = ThreadingHTTPServer(("127.0.0.1", port), H)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


# --- driver ----------------------------------------------------------------------
def rpc(client: httpx.Client, url: str, headers: dict, method: str, params: dict) -> dict:
    body = {"jsonrpc": "2.0", "id": str(uuid.uuid4()), "method": method, "params": params}
    r = client.post(f"{url.rstrip('/')}/a2a/json-rpc", json=body, headers=headers)
    if r.status_code != 200:
        sys.exit(f"{method} -> HTTP {r.status_code}: {r.text[:300]}")
    out = r.json()
    if "error" in out:
        sys.exit(f"{method} -> JSON-RPC error {out['error']}")
    return out["result"]


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--url", default="http://127.0.0.1:8000", help="scoring service base URL")
    p.add_argument("--issue-key", default="CNST-12")
    p.add_argument("--issue-id", default="10045")
    p.add_argument("--invocation-type", default="ISSUE_ASSIGNMENT")
    p.add_argument("--text", default="You have been assigned this work item.")
    p.add_argument("--cloud-id", default="simulated-cloud")
    p.add_argument("--site-url", default="https://example.atlassian.net")
    p.add_argument("--fake-jira", type=int, metavar="PORT", help="start a fake Jira on this port")
    p.add_argument("--image", help="drawing served by the fake Jira (PNG/JPEG)")
    p.add_argument("--cancel-after", type=float, help="send CancelTask after N seconds")
    p.add_argument("--timeout", type=float, default=120)
    args = p.parse_args()

    api_base = None
    if args.fake_jira:
        image = open(args.image, "rb").read() if args.image else base64.b64decode(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC")
        start_fake_jira(args.fake_jira, image, args.issue_key, args.issue_id)
        api_base = f"http://127.0.0.1:{args.fake_jira}"
        print(f"fake Jira on {api_base} (start the service with JIRA_API_BASE_URL={api_base})")
        token = "fake-token"
    else:
        token = os.environ.get("JIRA_TOKEN")
        if not token:
            sys.exit("Set JIRA_TOKEN (or use --fake-jira).")

    headers = {"Authorization": f"Bearer {unsigned_fit(None, args.cloud_id, args.site_url)}",
               "x-forge-oauth-system": token, "x-forge-oauth-user": token, "a2a-version": "1.0"}
    message = {"messageId": str(uuid.uuid4()), "role": "ROLE_USER", "parts": [
        {"text": args.text},
        {"data": {"userAccountId": "557058:simulated-user", "agentAccountId": "557058:agent",
                  "invocationType": args.invocation_type,
                  "issue": {"id": args.issue_id, "fields": {"key": args.issue_key,
                                                            "summary": "Score: Complex Figure — SYN-0007"}}}},
    ]}
    with httpx.Client(timeout=60) as client:
        t0 = time.time()
        task = rpc(client, args.url, headers, "SendMessage", {"message": message})["task"]
        print(f"SendMessage -> {task['status']['state']} in {time.time() - t0:.2f}s  task={task['id']}")
        canceled = False
        while task["status"]["state"] in ("TASK_STATE_WORKING", "TASK_STATE_SUBMITTED"):
            if time.time() - t0 > args.timeout:
                sys.exit("timed out waiting for the task")
            if args.cancel_after and not canceled and time.time() - t0 > args.cancel_after:
                task = rpc(client, args.url, headers, "CancelTask", {"id": task["id"]})
                print(f"CancelTask -> {task['status']['state']}")
                canceled = True
                continue
            time.sleep(1)
            task = rpc(client, args.url, headers, "GetTask", {"id": task["id"]})
            parts = task["status"]["message"].get("parts") or [{}]
            print(f"GetTask -> {task['status']['state']}: {(parts[0].get('text') or '')[:80]}")
    print("\n=== final task message ===")
    for part in task["status"]["message"].get("parts", []):
        print(part.get("text", ""))
    return 0 if task["status"]["state"] in ("TASK_STATE_COMPLETED", "TASK_STATE_INPUT_REQUIRED") else 1


if __name__ == "__main__":
    raise SystemExit(main())
