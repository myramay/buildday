"""Local viewer for the Constellate scoring service.

Serves a small web page on http://127.0.0.1:8090 that lets you pick a synthetic
drawing (or drop your own), sends it to the scoring service running on
http://127.0.0.1:8080, and shows the explained draft score.

Standard library only. Run from the repo root:
    py -3 local-viewer/serve.py
"""
import json
import os
import re
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
SYNTH = HERE.parent / "scoring-service" / "synth"
SETS = {"seed": SYNTH / "seed_set", "eval": SYNTH / "eval_set"}
SCORER = os.environ.get("SCORER_URL", "http://127.0.0.1:8080")
SECRET = os.environ.get("SCORING_SHARED_SECRET", "")
PORT = int(os.environ.get("VIEWER_PORT", "8090"))
SAFE_FILE = re.compile(r"^[A-Za-z0-9_-]+\.png$")


def load_samples():
    out = []
    seed_manifest = SETS["seed"] / "manifest.json"
    if seed_manifest.exists():
        for s in json.loads(seed_manifest.read_text(encoding="utf-8")):
            per = (s.get("ground_truth") or {}).get("per_element", [])
            out.append({"set": "seed", "id": s["id"], "file": s["file"],
                        "profile": s.get("profile", ""),
                        "truth": {e["element_id"]: e["score"] for e in per}})
    eval_truth = SETS["eval"] / "ground_truth.json"
    if eval_truth.exists():
        for s in json.loads(eval_truth.read_text(encoding="utf-8")):
            out.append({"set": "eval", "id": s["id"], "file": s["file"],
                        "profile": s.get("profile", ""),
                        "truth": {e["element_id"]: e["score"] for e in s.get("per_element", [])}})
    return out


def call_scorer(method, path, body=None):
    headers = {"Content-Type": "application/json"}
    if SECRET:
        headers["X-Constellate-Secret"] = SECRET
    req = urllib.request.Request(SCORER + path, data=body, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()
    except (urllib.error.URLError, OSError) as e:
        msg = {"error": {"code": "SCORER_UNREACHABLE",
                         "message": f"Can't reach the scoring service at {SCORER} ({e})."}}
        return 502, json.dumps(msg).encode()


class Handler(BaseHTTPRequestHandler):
    def _send(self, status, body, ctype="application/json"):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path in ("/", "/index.html"):
            return self._send(200, (HERE / "index.html").read_bytes(), "text/html; charset=utf-8")
        if path == "/api/samples":
            return self._send(200, json.dumps(load_samples()).encode())
        if path == "/api/health":
            status, body = call_scorer("GET", "/healthz")
            return self._send(status, body)
        m = re.match(r"^/samples/(seed|eval)/([^/]+)$", path)
        if m and SAFE_FILE.match(m.group(2)):
            f = SETS[m.group(1)] / m.group(2)
            if f.is_file():
                return self._send(200, f.read_bytes(), "image/png")
        self._send(404, b'{"error":"not found"}')

    def do_POST(self):
        if self.path != "/api/score":
            return self._send(404, b'{"error":"not found"}')
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0 or length > 25 * 1024 * 1024:
            return self._send(400, b'{"error":{"message":"Image missing or too large."}}')
        status, body = call_scorer("POST", "/score", self.rfile.read(length))
        self._send(status, body)

    def log_message(self, fmt, *args):
        pass


if __name__ == "__main__":
    print(f"Constellate viewer: http://127.0.0.1:{PORT}  (scorer: {SCORER})", flush=True)
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
