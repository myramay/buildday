#!/usr/bin/env bash
# Expose the local scoring service through a Cloudflare Quick Tunnel and print the
# commands to point the Forge app at it.
#
# Usage: scripts/dev-tunnel.sh [port]          (default port 8000)
#
# Start the service first, e.g.
#   cd scoring-service && FORGE_APP_ID=ari:cloud:ecosystem::app/<uuid> .venv/bin/uvicorn app.main:app --port 8000
#
# REMOTE_BASE_URL is substituted into forge-app/manifest.yml from the *shell environment*
# at deploy time (manifest environment variables), so it must be exported in the shell
# that runs `forge deploy`. A new quick-tunnel URL means a redeploy.
set -euo pipefail

port="${1:-8000}"

if ! command -v cloudflared >/dev/null 2>&1; then
  echo "cloudflared is required: brew install cloudflared" >&2
  echo "(or see https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/)" >&2
  exit 127
fi

if ! curl -fsS "http://127.0.0.1:${port}/healthz" >/dev/null 2>&1; then
  echo "warning: nothing answers http://127.0.0.1:${port}/healthz yet; start the scoring service first." >&2
fi

log="$(mktemp "${TMPDIR:-/tmp}/constellate_cloudflared.XXXXXX")"
tunnel_pid=""
cleanup() {
  [[ -n "$tunnel_pid" ]] && kill "$tunnel_pid" 2>/dev/null || true
  rm -f "$log"
}
trap cleanup EXIT INT TERM

cloudflared --no-autoupdate tunnel --url "http://localhost:${port}" >"$log" 2>&1 &
tunnel_pid=$!

url=""
for _ in $(seq 1 300); do
  if ! kill -0 "$tunnel_pid" 2>/dev/null; then
    cat "$log" >&2
    echo "cloudflared exited before providing a Quick Tunnel URL" >&2
    exit 1
  fi
  url="$(grep -Eom1 'https://[[:alnum:]-]+\.trycloudflare\.com' "$log" || true)"
  [[ -n "$url" ]] && break
  sleep 0.1
done
[[ -z "$url" ]] && { echo "timed out waiting for the tunnel URL" >&2; exit 1; }

cat <<EOF

Tunnel ready: ${url}  ->  http://localhost:${port}

Check it:   curl -s ${url}/healthz

Point the Forge app at it (in another terminal):
  export PATH=~/.nvm/versions/node/v24.23.0/bin:\$PATH
  cd forge-app
  export REMOTE_BASE_URL=${url}
  forge deploy --environment development --approve MAJOR_VERSION_RULE SYSTEM_USER_CHANGE_RULE
  forge install --upgrade --site <your-site>.atlassian.net --product jira --environment development

(The first deploy that adds the agent connector asks to approve SYSTEM_USER_CHANGE_RULE:
the app system user stops being @-mentionable; the agent becomes mentionable instead.
On a demo site use: forge install --upgrade --demo-site --product jira)

Press Ctrl+C to stop the tunnel.
EOF

wait "$tunnel_pid"
