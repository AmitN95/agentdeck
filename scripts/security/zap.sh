#!/usr/bin/env bash
# Runs OWASP ZAP against a throwaway team server: Docker Compose with its own database, secrets made now, removed after.
#   scripts/security/zap.sh [pr|full]
#   pr    (default) a short baseline scan, and every API route signed in, looked at without attacking
#   full  a longer baseline scan, and an active scan (attacks) of every API route
# Needs Docker, Node and `npm ci` in server/. On your own computer the findings are printed; in CI only their counts,
# because logs and artifacts of a public repository are public.
set -euo pipefail
cd "$(dirname "$0")/../.."
MODE="${1:-pr}"
case "$MODE" in
  pr) SPIDER=1; API=(-S) ;;
  full) SPIDER=5; API=(-T 30) ;;
  *) echo "usage: $0 [pr|full]" >&2; exit 2 ;;
esac
ZAP=ghcr.io/zaproxy/zaproxy:2.17.0@sha256:9624669db72f54d86c4b46a7064518bd9bf79d8c61a4c31befa9923489f328af
POSTGRES=postgres:17-alpine@sha256:84962f84a57fd2e6333de040999ad81cb6497e10bbf428579955fec06c5db325
PROJECT=agentdeck-zap
WORK="$(mktemp -d)"
TOKEN="$(openssl rand -hex 24)" # the admin token of this server only
printf 'TEAM_TOKEN=%s\nPOSTGRES_PASSWORD=%s\nPORT=%s\n' "$TOKEN" "$(openssl rand -hex 16)" "${ZAP_PORT:-8799}" > "$WORK/env"
printf 'services:\n  db:\n    image: %s\n' "$POSTGRES" > "$WORK/pin.yml"
compose() { docker compose -p "$PROJECT" --env-file "$WORK/env" -f server/docker-compose.yml -f "$WORK/pin.yml" "$@"; }
trap 'compose down -v >/dev/null 2>&1 || true; rm -rf "$WORK"' EXIT

echo "Starting a throwaway team server"
compose up -d --build --wait >"$WORK/compose.log" 2>&1 || { cat "$WORK/compose.log"; exit 1; }
signed_in() { curl -fsS -o /dev/null -H "Authorization: Bearer $TOKEN" "http://127.0.0.1:${ZAP_PORT:-8799}/v1/whoami"; }
signed_in
node scripts/security/openapi.mjs http://server:8787 "$WORK/openapi.json"
chmod 777 "$WORK" # ZAP's own user writes its reports here
chmod 644 "$WORK/openapi.json"

# zap NAME SCRIPT ARGS...: ZAP's output goes to a file, since it lists what it finds.
zap() {
  local name="$1"
  shift
  echo "ZAP $name scan"
  if ! docker run --rm --network "${PROJECT}_default" -v "$WORK:/zap/wrk:rw" -e ZAP_AUTH_HEADER_VALUE -e ZAP_AUTH_HEADER_SITE "$ZAP" "$@" -I -J "$name.json" >"$WORK/$name.log" 2>&1 || [ ! -s "$WORK/$name.json" ]; then
    echo "The $name scan did not finish. Its last errors:" >&2
    grep -E "ERROR|Exception|Failed" "$WORK/$name.log" | tail -20 >&2 || true
    exit 1
  fi
}
zap baseline zap-baseline.py -t http://server:8787/board -m "$SPIDER"
ZAP_AUTH_HEADER_VALUE="Bearer $TOKEN" ZAP_AUTH_HEADER_SITE=server zap api zap-api-scan.py -t openapi.json -f openapi "${API[@]}"

grep -E "Number of Imported URLs|Total of [0-9]+ URLs" "$WORK/baseline.log" "$WORK/api.log" | sed "s|$WORK/||" || true
signed_in || { echo "The server stopped answering during the scan" >&2; exit 1; }
details=()
[ -n "${CI:-}" ] || details=(--details)
node scripts/security/zap-gate.mjs ${details[@]+"${details[@]}"} "$WORK/baseline.json" "$WORK/api.json"
