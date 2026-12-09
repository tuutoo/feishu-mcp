#!/usr/bin/env bash
set -euo pipefail
image="${1:?Usage: docker-smoke.sh IMAGE}"
name="feishu-mcp-smoke-$$-$RANDOM"
volume="$name-data"
cleanup() {
  docker rm -f "$name" >/dev/null 2>&1 || true
  docker volume rm "$volume" >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker volume create "$volume" >/dev/null
docker run -d --name "$name" --network none --init --read-only \
  --tmpfs /tmp:rw,noexec,nosuid,size=32m --stop-timeout 35 \
  --cap-drop ALL --security-opt no-new-privileges:true \
  -e APP_ID=example-app -e APP_SECRET=example-secret \
  -e PUBLIC_BASE_URL=https://mcp.example.com \
  -e MCP_OWNER_PASSWORD=synthetic-owner-password-for-ci-only \
  -e ADMIN_PASSWORD=synthetic-admin-password-for-ci-only \
  -e ENABLE_WRITE=false -e ENABLE_USER_OAUTH=true \
  -e 'USER_OAUTH_SCOPES=contact:user.base:readonly docx:document:readonly drive:drive:readonly' \
  -e HOST=0.0.0.0 -e PORT=8787 -e STATE_PATH=/app/data/oauth.json \
  -v "$volume:/app/data" "$image" >/dev/null

for attempt in $(seq 1 30); do
  if docker exec "$name" node -e 'fetch("http://127.0.0.1:8787/healthz").then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))'; then
    docker exec "$name" node -e 'Promise.all([fetch("http://127.0.0.1:8787/admin/"),fetch("http://127.0.0.1:8787/admin/api/status"),fetch("http://127.0.0.1:8787/mcp")]).then(([a,b,c])=>process.exit(a.ok&&b.status===401&&c.status===401?0:1)).catch(()=>process.exit(1))'
    echo "Isolated container health and authentication boundaries passed."
    exit 0
  fi
  sleep 1
done
echo "Isolated container failed to become healthy." >&2
exit 1
