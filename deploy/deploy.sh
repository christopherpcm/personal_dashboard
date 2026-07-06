#!/usr/bin/env bash
# FlowTick one-command deploy: ECR + App Runner (the entire AWS footprint besides Cognito).
# Prereqs: AWS CLI configured, Docker installed. First run creates everything; later runs redeploy.
#
# Usage:
#   ./deploy/deploy.sh                # uses deploy/.env.prod for runtime env vars
#   AWS_REGION=us-east-1 ./deploy/deploy.sh
set -euo pipefail

APP_NAME="${APP_NAME:-flowtick}"
AWS_REGION="${AWS_REGION:-$(aws configure get region)}"
ENV_FILE="$(dirname "$0")/.env.prod"

command -v aws >/dev/null || { echo "aws CLI not found"; exit 1; }
command -v docker >/dev/null || { echo "docker not found"; exit 1; }
[ -f "$ENV_FILE" ] || { echo "Missing $ENV_FILE (copy deploy/.env.prod.example and fill it in)"; exit 1; }

ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
ECR_URI="$ACCOUNT_ID.dkr.ecr.$AWS_REGION.amazonaws.com/$APP_NAME"
GIT_SHA=$(git rev-parse --short HEAD)

echo "==> 1/5 Ensure ECR repository"
aws ecr describe-repositories --repository-names "$APP_NAME" --region "$AWS_REGION" >/dev/null 2>&1 \
  || aws ecr create-repository --repository-name "$APP_NAME" --region "$AWS_REGION" >/dev/null

echo "==> 2/5 Build image ($GIT_SHA)"
docker build -t "$APP_NAME:$GIT_SHA" --target runtime .
docker tag "$APP_NAME:$GIT_SHA" "$ECR_URI:$GIT_SHA"
docker tag "$APP_NAME:$GIT_SHA" "$ECR_URI:latest"

echo "==> 3/5 Push to ECR"
aws ecr get-login-password --region "$AWS_REGION" | docker login --username AWS --password-stdin "$ECR_URI"
docker push "$ECR_URI:$GIT_SHA"
docker push "$ECR_URI:latest"

echo "==> 4/5 Ensure ECR access role for App Runner"
ROLE_NAME="${APP_NAME}-apprunner-ecr-access"
ROLE_ARN=$(aws iam get-role --role-name "$ROLE_NAME" --query 'Role.Arn' --output text 2>/dev/null || true)
if [ -z "$ROLE_ARN" ] || [ "$ROLE_ARN" = "None" ]; then
  ROLE_ARN=$(aws iam create-role --role-name "$ROLE_NAME" \
    --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"build.apprunner.amazonaws.com"},"Action":"sts:AssumeRole"}]}' \
    --query 'Role.Arn' --output text)
  aws iam attach-role-policy --role-name "$ROLE_NAME" \
    --policy-arn arn:aws:iam::aws:policy/service-role/AWSAppRunnerServicePolicyForECRAccess
  echo "    created $ROLE_ARN (waiting for IAM propagation)"; sleep 12
fi
# NOTE: no instance role is created — the app makes zero AWS API calls at runtime (plan.md §13).

echo "==> 5/5 Create or redeploy App Runner service"
# Runtime env vars from deploy/.env.prod -> {"KEY":"value",...}
ENV_JSON=$(grep -v '^\s*#' "$ENV_FILE" | grep '=' | awk -F= '{k=$1; sub(/^[^=]*=/,""); printf "\"%s\":\"%s\",", k, $0}' | sed 's/,$//')
SERVICE_ARN=$(aws apprunner list-services --region "$AWS_REGION" \
  --query "ServiceSummaryList[?ServiceName=='$APP_NAME'].ServiceArn | [0]" --output text)

if [ "$SERVICE_ARN" = "None" ] || [ -z "$SERVICE_ARN" ]; then
  # min 1 / max 1 instance per plan.md §13 [DECISION]
  ASC_ARN=$(aws apprunner create-auto-scaling-configuration --region "$AWS_REGION" \
    --auto-scaling-configuration-name "${APP_NAME}-single" --min-size 1 --max-size 1 --max-concurrency 100 \
    --query 'AutoScalingConfiguration.AutoScalingConfigurationArn' --output text)
  aws apprunner create-service --region "$AWS_REGION" --service-name "$APP_NAME" \
    --auto-scaling-configuration-arn "$ASC_ARN" \
    --health-check-configuration Protocol=HTTP,Path=/healthz,Interval=10,Timeout=5,HealthyThreshold=1,UnhealthyThreshold=3 \
    --instance-configuration Cpu="0.25 vCPU",Memory="0.5 GB" \
    --source-configuration "{
      \"AuthenticationConfiguration\": {\"AccessRoleArn\": \"$ROLE_ARN\"},
      \"AutoDeploymentsEnabled\": false,
      \"ImageRepository\": {
        \"ImageIdentifier\": \"$ECR_URI:latest\",
        \"ImageRepositoryType\": \"ECR\",
        \"ImageConfiguration\": {\"Port\": \"8080\", \"RuntimeEnvironmentVariables\": {$ENV_JSON}}
      }
    }"
  echo "Service creation started. URL (once running):"
else
  aws apprunner start-deployment --service-arn "$SERVICE_ARN" --region "$AWS_REGION" >/dev/null
  echo "Redeploy started. URL:"
fi

aws apprunner list-services --region "$AWS_REGION" \
  --query "ServiceSummaryList[?ServiceName=='$APP_NAME'].ServiceUrl | [0]" --output text
echo "Done. Remember (one-time): add https://<url>/auth/callback to the Cognito app client callback URLs."
