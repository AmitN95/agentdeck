#!/usr/bin/env bash
# Deploys the AgentDeck team server to Google Cloud. Needs: gcloud (signed in), terraform, a project with billing.
#   ./deploy.sh <project-id> [region] ["Team name"]
# Run again without them, it updates the same server: they come from Terraform's state in this folder.
# Terraform shows each plan and asks before creating anything.
set -euo pipefail
cd "$(dirname "$0")"
# Terraform's state holds the admin token and the database password: only you may read it, also one written before.
umask 077
chmod 600 terraform.tfstate terraform.tfstate.backup 2>/dev/null || true
# shellcheck source=../preflight.sh
source ../preflight.sh
OLD_PROJECT="$(previous project)"
OLD_REGION="$(previous region)"
OLD_TEAM="$(previous team)"
PROJECT="${1:-$OLD_PROJECT}"
[ -n "$PROJECT" ] || { echo 'usage: ./deploy.sh <project-id> [region] ["Team name"]' >&2; exit 1; }
REGION="${2:-${OLD_REGION:-europe-west1}}"
TEAM="${3:-${OLD_TEAM:-AgentDeck team}}"
same_as_before project "$PROJECT" "$OLD_PROJECT"
same_as_before region "$REGION" "$OLD_REGION"
VARS=(-var "project=$PROJECT" -var "region=$REGION" -var "team_name=$TEAM" -var "history_days=${HISTORY_DAYS:-}")

echo "Checking tools"
need terraform "brew install terraform"
need gcloud "brew install --cask google-cloud-sdk"
need node "brew install node"
command -v gcloud >/dev/null && signed_in "gcloud auth print-access-token" "gcloud auth login && gcloud auth application-default login"
command -v gcloud >/dev/null && signed_in "gcloud projects describe $PROJECT" "check the project id, or create one at console.cloud.google.com (billing must be on)"
done_preflight
echo "Team \"$TEAM\" in $PROJECT, $REGION"

terraform init -input=false >/dev/null
echo "Step 1/3: APIs and the image registry"
terraform apply "${VARS[@]}" -target=google_artifact_registry_repository.agentdeck
REGISTRY="$(terraform output -raw registry)"

echo "Step 2/3: build the server image in Cloud Build (no local Docker needed)"
# The time too: with the commit alone, files changed but not committed would reuse a tag and Terraform would see no change.
TAG="$(git -C ../.. rev-parse --short HEAD 2>/dev/null || echo image)-$(date +%s)"
IMAGE="$REGISTRY/server:$TAG"
# The ignore file keeps server/.env and database backups on this computer.
gcloud builds submit ../../server --ignore-file "$(cd ../../server && pwd)/.dockerignore" --project "$PROJECT" --region "$REGION" --tag "$IMAGE"

echo "Step 3/3: database, secrets and the Cloud Run service"
terraform apply "${VARS[@]}" -var "image=$IMAGE"

print_invite "$(terraform output -raw url)" "$(terraform output -raw team_token)" gcp "$TEAM"
