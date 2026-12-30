#!/usr/bin/env bash
# Deploys the AgentDeck team server to Railway: the server plus a Postgres database, with an HTTPS domain.
#   ./deploy.sh ["Team name"]
# Needs the Railway CLI (brew install railway) signed in (railway login). Re-running redeploys the same project
# and keeps its team name unless you give another.
set -euo pipefail
cd "$(dirname "$0")"
umask 077 # the admin token is kept in a file here: only you may read it
# shellcheck source=../preflight.sh
source ../preflight.sh
SERVICE=agentdeck-server

echo "Checking tools"
need railway "brew install railway"
need node "brew install node"
need openssl "brew install openssl"
need curl "brew install curl"
command -v railway >/dev/null && signed_in "railway whoami" "railway login"
if command -v railway >/dev/null; then
  # Read whole: grep -q would close the pipe early, which pipefail takes for a failure.
  help="$(railway variable set --help 2>/dev/null || true)"
  case "$help" in
    *--stdin*) ;;
    *)
      echo "✗ This Railway CLI is too old. Update it with:  brew upgrade railway" >&2
      MISSING=1
      ;;
  esac
fi
done_preflight

STATE=.railway-team # remembers the admin token and the team name between runs (git-ignored)
TEAM_TOKEN=""
TEAM_NAME=""
if [ -f "$STATE" ]; then
  # shellcheck disable=SC1090 # our own state file, written below
  source "$STATE"
  # A file from before names were kept: leave the name Railway has, rather than reset it.
  TEAM="${1:-$TEAM_NAME}"
else
  TEAM_TOKEN="$(openssl rand -hex 24)"
  TEAM="${1:-AgentDeck team}"
fi
{
  printf 'TEAM_TOKEN=%s\n' "$TEAM_TOKEN"
  [ -z "$TEAM" ] || printf 'TEAM_NAME=%q\n' "$TEAM"
} > "$STATE"

cd ../../server
if ! railway status >/dev/null 2>&1; then
  echo "Creating the Railway project"
  railway init --name agentdeck
fi
if ! railway variables --service Postgres >/dev/null 2>&1; then
  echo "Adding Postgres"
  railway add --database postgres
fi
if ! railway variables --service "$SERVICE" >/dev/null 2>&1; then
  railway add --service "$SERVICE"
fi
echo "Setting the server's variables"
# On standard input: arguments can be read by other people on this computer.
printf '%s' "$TEAM_TOKEN" | railway variable set TEAM_TOKEN --stdin --service "$SERVICE" --skip-deploys >/dev/null
# shellcheck disable=SC2016 # ${{Postgres.DATABASE_URL}} is a Railway reference, expanded by Railway
railway variables --service "$SERVICE" --skip-deploys \
  ${TEAM:+--set "TEAM_NAME=$TEAM"} \
  --set "AGENTDECK_KIND=railway" \
  ${HISTORY_DAYS:+--set "HISTORY_DAYS=$HISTORY_DAYS"} \
  --set 'DATABASE_URL=${{Postgres.DATABASE_URL}}' >/dev/null
echo "Deploying (builds server/Dockerfile)"
railway up --service "$SERVICE" --ci
DOMAIN="$(railway domain --service "$SERVICE" 2>/dev/null | grep -Eo '[a-z0-9.-]+\.up\.railway\.app' | head -1)"
[ -n "$DOMAIN" ] || { echo "Deployed, but no domain found: run 'railway domain --service $SERVICE' and use that URL." >&2; exit 1; }

echo "Waiting for the server to answer"
for _ in $(seq 1 30); do curl -fs "https://$DOMAIN/health" >/dev/null && break; sleep 5; done
print_invite "https://$DOMAIN" "$TEAM_TOKEN" railway "${TEAM:-AgentDeck team}"
