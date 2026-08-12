#!/usr/bin/env bash
# FlowTick one-command deploy: ECR + ECS Express Mode (App Runner closed to new
# customers April 30, 2026 — Express Mode is AWS's replacement path).
# Prereqs: AWS CLI configured, Docker installed, jq installed, the two Express
# Mode IAM roles already created (see deploy/README.md), a reachable Postgres.
#
# Usage:
#   EXECUTION_ROLE_ARN=... INFRASTRUCTURE_ROLE_ARN=... ./deploy/deploy.sh
#   AWS_REGION=us-east-1 EXECUTION_ROLE_ARN=... INFRASTRUCTURE_ROLE_ARN=... ./deploy/deploy.sh
set -euo pipefail

APP_NAME="${APP_NAME:-flowtick}"
AWS_REGION="${AWS_REGION:-$(aws configure get region)}"
CLUSTER="${ECS_CLUSTER:-default}"
CONTAINER_PORT="${CONTAINER_PORT:-8080}"
ENV_FILE="$(dirname "$0")/.env.prod"

# From deploy/README.md step 1 — the two Express Mode IAM roles (create once).
EXECUTION_ROLE_ARN="${EXECUTION_ROLE_ARN:?Set EXECUTION_ROLE_ARN (flowtick-ecs-execution-role ARN)}"
INFRASTRUCTURE_ROLE_ARN="${INFRASTRUCTURE_ROLE_ARN:?Set INFRASTRUCTURE_ROLE_ARN (flowtick-ecs-infra-role ARN)}"

command -v aws >/dev/null || { echo "aws CLI not found"; exit 1; }
command -v docker >/dev/null || { echo "docker not found"; exit 1; }
command -v jq >/dev/null || { echo "jq not found (brew install jq)"; exit 1; }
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

echo "==> 3/5 Push to ECR"
aws ecr get-login-password --region "$AWS_REGION" | docker login --username AWS --password-stdin "$ECR_URI"
docker push "$ECR_URI:$GIT_SHA"

echo "==> 4/5 Build container + network configuration from $ENV_FILE"
# SECURITY (audit finding M-4, docs/security-audit-2026-07-28.md):
# Task-definition `environment` values are stored in PLAINTEXT and readable by
# anyone holding ecs:DescribeTaskDefinition — a common read-only grant — and
# every past revision keeps them forever. Sensitive keys must therefore travel
# as `secrets` (valueFrom -> Secrets Manager / SSM), which ECS resolves at task
# start and never persists in the definition.
#
# SENSITIVE_KEYS below are pushed to Secrets Manager (one secret per key, under
# /flowtick/<key>) and referenced by ARN; everything else stays plain config.
# Set SKIP_SECRET_SYNC=1 to reference existing secrets without rewriting their
# values (e.g. when they are rotated out of band).
# TOKEN_ENCRYPTION_KEY belongs here above all: it DECRYPTS the stored
# Google/Outlook refresh tokens. Shipping it as a plaintext task-definition
# env var would put the key and the ciphertext within one
# ecs:DescribeTaskDefinition call of each other, which is no encryption at all.
SENSITIVE_KEYS="DATABASE_URL VAPID_PRIVATE_KEY GOOGLE_CLIENT_SECRET MS_CLIENT_SECRET UNSUBSCRIBE_SECRET TOKEN_ENCRYPTION_KEY ANTHROPIC_API_KEY"

is_sensitive() {
  case " $SENSITIVE_KEYS " in *" $1 "*) return 0 ;; *) return 1 ;; esac
}

ENV_ENTRIES="[]"
SECRET_ENTRIES="[]"
while IFS= read -r line; do
  case "$line" in ''|\#*) continue ;; esac
  case "$line" in *=*) ;; *) continue ;; esac
  key="${line%%=*}"
  value="${line#*=}"
  [ -n "$value" ] || continue   # blank => feature stays dormant; don't ship an empty secret
  if is_sensitive "$key"; then
    secret_name="/flowtick/${key}"
    if [ "${SKIP_SECRET_SYNC:-0}" != "1" ]; then
      # create-or-update, idempotent
      aws secretsmanager create-secret --region "$AWS_REGION" --name "$secret_name" \
        --secret-string "$value" >/dev/null 2>&1 \
      || aws secretsmanager put-secret-value --region "$AWS_REGION" --secret-id "$secret_name" \
        --secret-string "$value" >/dev/null
    fi
    secret_arn=$(aws secretsmanager describe-secret --region "$AWS_REGION" \
      --secret-id "$secret_name" --query ARN --output text)
    [ -n "$secret_arn" ] && [ "$secret_arn" != "None" ] || {
      echo "Could not resolve secret $secret_name — check IAM permissions"; exit 1; }
    SECRET_ENTRIES=$(jq -n --argjson acc "$SECRET_ENTRIES" --arg n "$key" --arg v "$secret_arn" \
      '$acc + [{name: $n, valueFrom: $v}]')
    echo "    $key -> Secrets Manager ($secret_name)"
  else
    ENV_ENTRIES=$(jq -n --argjson acc "$ENV_ENTRIES" --arg n "$key" --arg v "$value" \
      '$acc + [{name: $n, value: $v}]')
  fi
done < "$ENV_FILE"

# The execution role is what pulls `secrets` at task start — without this it
# fails with a ResourceInitializationError instead of anything obvious.
EXEC_ROLE_NAME="${EXECUTION_ROLE_ARN##*/}"
if [ "$(jq -r 'length' <<<"$SECRET_ENTRIES")" != "0" ]; then
  # FATAL on failure, deliberately. If the execution role cannot read these
  # secrets, every task fails to start with an opaque
  # ResourceInitializationError — i.e. a silent warning here buys an outage in
  # step 5. Aborting now leaves the RUNNING service untouched.
  if ! aws iam put-role-policy --role-name "$EXEC_ROLE_NAME" \
    --policy-name flowtick-read-secrets \
    --policy-document "$(jq -n --argjson arns "$(jq '[.[].valueFrom]' <<<"$SECRET_ENTRIES")" \
      '{Version:"2012-10-17",Statement:[{Effect:"Allow",Action:["secretsmanager:GetSecretValue"],Resource:$arns}]}')" \
    >/dev/null; then
    echo "FATAL: could not attach flowtick-read-secrets to $EXEC_ROLE_NAME."
    echo "       Tasks would fail to start (ResourceInitializationError), so this deploy is aborting"
    echo "       BEFORE touching the running service. Grant iam:PutRolePolicy or attach the policy manually."
    exit 1
  fi
  echo "    execution role $EXEC_ROLE_NAME can read $(jq -r 'length' <<<"$SECRET_ENTRIES") secret(s)"
fi

PRIMARY_CONTAINER=$(jq -n --arg image "$ECR_URI:$GIT_SHA" --argjson port "$CONTAINER_PORT" \
  --argjson env "$ENV_ENTRIES" --argjson secrets "$SECRET_ENTRIES" \
  '{image: $image, containerPort: $port, environment: $env, secrets: $secrets}')

# Public subnets to run the task in (avoids a NAT Gateway — this app needs
# outbound internet for Cognito + calendar-sync OAuth calls). "Public" = routes
# to an internet gateway; MapPublicIpOnLaunch is NOT a reliable signal (custom
# VPCs, e.g. this project's FlowTick-VPC, often leave it false on IGW subnets).
# Override with SUBNET_IDS=subnet-a,subnet-b to skip detection entirely; set
# VPC_ID to scope detection to a specific VPC (defaults to the account's
# default VPC, if one still exists).
if [ -z "${SUBNET_IDS:-}" ]; then
  VPC_ID="${VPC_ID:-$(aws ec2 describe-vpcs --region "$AWS_REGION" --filters Name=isDefault,Values=true --query 'Vpcs[0].VpcId' --output text)}"
  [ -n "$VPC_ID" ] && [ "$VPC_ID" != "None" ] || { echo "No default VPC found — set VPC_ID or SUBNET_IDS explicitly"; exit 1; }
  IGW_ID=$(aws ec2 describe-internet-gateways --region "$AWS_REGION" --filters Name=attachment.vpc-id,Values="$VPC_ID" \
    --query 'InternetGateways[0].InternetGatewayId' --output text)
  [ -n "$IGW_ID" ] && [ "$IGW_ID" != "None" ] || { echo "No internet gateway attached to $VPC_ID — set SUBNET_IDS explicitly"; exit 1; }
  SUBNET_IDS=$(aws ec2 describe-route-tables --region "$AWS_REGION" --filters Name=vpc-id,Values="$VPC_ID" \
    --query "RouteTables[?Routes[?GatewayId=='$IGW_ID']].Associations[].SubnetId" --output text | tr '\t' ',')
  [ -n "$SUBNET_IDS" ] || { echo "No subnets route to $IGW_ID in $VPC_ID — set SUBNET_IDS explicitly"; exit 1; }
fi
NETWORK_CONFIG=$(jq -n --arg subnets "$SUBNET_IDS" '{subnets: ($subnets | split(","))}')

echo "==> 5/5 Create or update the Express Mode service"
# Express Mode auto-suffixes service names created via the console (e.g.
# "flowtick-4c6f") — set SERVICE_NAME to match an existing one; otherwise this
# looks for an exact "$APP_NAME" match (what a CLI-created service is named).
SERVICE_NAME="${SERVICE_NAME:-$APP_NAME}"
SERVICE_ARN=$(aws ecs describe-services --region "$AWS_REGION" --cluster "$CLUSTER" --services "$SERVICE_NAME" \
  --query "services[?status=='ACTIVE'].serviceArn | [0]" --output text 2>/dev/null || true)

if [ -z "$SERVICE_ARN" ] || [ "$SERVICE_ARN" = "None" ]; then
  # TASK_ROLE_ARN (optional): the IN-APP identity the container runs as — needed
  # for cross-account SES (the task assumes the SES account's send role). Unset
  # → no task role (app makes no other AWS calls). NOTE: for an ALREADY-created
  # service, the task role must be set on the task definition (console/CLI) —
  # this flag only applies at first create.
  aws ecs create-express-gateway-service --region "$AWS_REGION" \
    --service-name "$APP_NAME" \
    --cluster "$CLUSTER" \
    --execution-role-arn "$EXECUTION_ROLE_ARN" \
    --infrastructure-role-arn "$INFRASTRUCTURE_ROLE_ARN" \
    ${TASK_ROLE_ARN:+--task-role-arn "$TASK_ROLE_ARN"} \
    --health-check-path /healthz \
    --cpu 256 --memory 512 \
    --scaling-target minTaskCount=1,maxTaskCount=1 \
    --primary-container "$PRIMARY_CONTAINER" \
    --network-configuration "$NETWORK_CONFIG"
  echo "Service creation started. Check the ECS console (service's Networking tab) for the AWS-provided HTTPS URL."
  echo "One-time follow-up: add https://<that-url>/auth/callback to the Cognito app client, then rerun this script."
else
  # Reassert the task role on every redeploy — update generates a fresh task
  # definition revision from --primary-container, which would otherwise drop a
  # previously-set task role and silently break cross-account SES.
  aws ecs update-express-gateway-service --region "$AWS_REGION" \
    --service-arn "$SERVICE_ARN" \
    ${TASK_ROLE_ARN:+--task-role-arn "$TASK_ROLE_ARN"} \
    --primary-container "$PRIMARY_CONTAINER"
  echo "Redeploy started for $SERVICE_ARN"
fi

# --- custom domain + WAF re-assertion (idempotent) --------------------------
# Express Mode owns the ALB/listener; a redeploy can reset the listener's certs
# and the host-header rule, and (defensively) we re-assert the WAF association.
# Gated on CUSTOM_DOMAIN — unset → skipped entirely (base *.on.aws URL only).
#   CUSTOM_DOMAIN=flowtick.pcmtech.com
#   CUSTOM_DOMAIN_CERT_ARN=arn:aws:acm:...:certificate/...
#   WAF_ACL_ARN=arn:aws:wafv2:...:regional/webacl/...   (optional)
if [ -n "${CUSTOM_DOMAIN:-}" ]; then
  echo "==> Re-asserting custom domain $CUSTOM_DOMAIN on the Express ALB"
  ALB_ARN=$(aws elbv2 describe-load-balancers --region "$AWS_REGION" \
    --query "LoadBalancers[?contains(LoadBalancerName,'ecs-express-gateway')].LoadBalancerArn|[0]" --output text)
  LISTENER_ARN=$(aws elbv2 describe-listeners --region "$AWS_REGION" --load-balancer-arn "$ALB_ARN" \
    --query "Listeners[?Port==\`443\`].ListenerArn|[0]" --output text)
  if [ -n "${CUSTOM_DOMAIN_CERT_ARN:-}" ] && [ -n "$LISTENER_ARN" ] && [ "$LISTENER_ARN" != "None" ]; then
    aws elbv2 add-listener-certificates --region "$AWS_REGION" --listener-arn "$LISTENER_ARN" \
      --certificates CertificateArn="$CUSTOM_DOMAIN_CERT_ARN" >/dev/null 2>&1 || true
    # ensure the forwarding rule's host-header includes BOTH the .on.aws host and the custom domain
    RULE_ARN=$(aws elbv2 describe-rules --region "$AWS_REGION" --listener-arn "$LISTENER_ARN" \
      --query "Rules[?Actions[0].Type=='forward'].RuleArn|[0]" --output text)
    ONAWS_HOST=$(aws elbv2 describe-rules --region "$AWS_REGION" --listener-arn "$LISTENER_ARN" \
      --query "Rules[?Actions[0].Type=='forward'].Conditions[0].HostHeaderConfig.Values[]" --output text | tr '\t' '\n' | grep 'on.aws' | head -1)
    if [ -n "$RULE_ARN" ] && [ "$RULE_ARN" != "None" ]; then
      aws elbv2 modify-rule --region "$AWS_REGION" --rule-arn "$RULE_ARN" \
        --conditions "[{\"Field\":\"host-header\",\"HostHeaderConfig\":{\"Values\":[\"$ONAWS_HOST\",\"$CUSTOM_DOMAIN\"]}}]" >/dev/null 2>&1 || true
    fi
  fi
  if [ -n "${WAF_ACL_ARN:-}" ] && [ -n "$ALB_ARN" ] && [ "$ALB_ARN" != "None" ]; then
    aws wafv2 associate-web-acl --region "$AWS_REGION" --web-acl-arn "$WAF_ACL_ARN" --resource-arn "$ALB_ARN" >/dev/null 2>&1 || true
  fi
  echo "    custom domain + WAF re-asserted (best-effort)"
fi

echo "Done. After the first deploy, remember to also add the RDS security group inbound rule"
echo "(PostgreSQL/5432 from this service's auto-created security group) if you haven't already."
