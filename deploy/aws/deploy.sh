#!/usr/bin/env bash
# Deploys the AgentDeck team server to AWS. Needs: aws CLI (signed in), terraform, Docker with buildx.
#   ./deploy.sh [region] ["Team name"]
# Run again without them, it updates the same server: the region and name come from Terraform's state in this folder.
# Terraform shows each plan and asks before creating anything.
set -euo pipefail
cd "$(dirname "$0")"
# Terraform's state holds the admin token and the database password: only you may read it, also one written before.
umask 077
chmod 600 terraform.tfstate terraform.tfstate.backup 2>/dev/null || true
# shellcheck source=../preflight.sh
source ../preflight.sh
OLD_REGION="$(previous region)"
OLD_TEAM="$(previous team)"
REGION="${1:-${OLD_REGION:-eu-central-1}}"
TEAM="${2:-${OLD_TEAM:-AgentDeck team}}"
same_as_before region "$REGION" "$OLD_REGION"
VARS=(-var "region=$REGION" -var "team_name=$TEAM" -var "history_days=${HISTORY_DAYS:-}")

echo "Checking tools"
need terraform "brew install terraform"
need aws "brew install awscli"
need docker "install Docker Desktop from https://docker.com/products/docker-desktop"
need node "brew install node"
need curl "brew install curl"
command -v aws >/dev/null && signed_in "aws sts get-caller-identity" "aws configure   (or aws sso login)"
command -v docker >/dev/null && signed_in "docker info" "open Docker Desktop and wait until it is running"
done_preflight
echo "Team \"$TEAM\" in $REGION"

# The server checks the database's certificate against Amazon's own authorities for this region.
DATABASE_CA="$(curl -fsS "https://truststore.pki.rds.amazonaws.com/$REGION/$REGION-bundle.pem")"
VARS+=(-var "database_ca=$DATABASE_CA")

terraform init -input=false >/dev/null
echo "Step 1/3: the image registry (ECR)"
terraform apply "${VARS[@]}" -target=aws_ecr_repository.server
REGISTRY="$(terraform output -raw registry)"

echo "Step 2/3: build and push the server image (linux/arm64 for Fargate ARM)"
aws ecr get-login-password --region "$REGION" | docker login --username AWS --password-stdin "${REGISTRY%%/*}"
# Tags cannot be reused (the registry is immutable), so deploying a commit again needs a new one.
TAG="$(git -C ../.. rev-parse --short HEAD 2>/dev/null || echo image)-$(date +%s)"
IMAGE="$REGISTRY:$TAG"
docker buildx build --platform linux/arm64 --tag "$IMAGE" --push ../../server

echo "Step 3/3: database, secrets, ECS service, load balancer and CloudFront (CloudFront takes a few minutes)"
terraform apply "${VARS[@]}" -var "image=$IMAGE"

echo "Waiting for CloudFront to answer (can take a few minutes)"
for _ in $(seq 1 60); do curl -fs "$(terraform output -raw url)/health" >/dev/null && break; sleep 10; done
print_invite "$(terraform output -raw url)" "$(terraform output -raw team_token)" aws "$TEAM"
