# Deploying FlowTick

Total AWS footprint: **Cognito (existing) + ECS Express Mode (Fargate + ALB) + ECR**.
No CDK/CloudFormation — one script.

> App Runner is closed to new customers as of April 30, 2026. Amazon ECS Express
> Mode is AWS's recommended replacement — same "just give it an image" simplicity,
> but it provisions an Application Load Balancer too (a fixed ~$16-18/mo floor that
> App Runner didn't have) and runs tasks directly in your VPC's subnets (no separate
> "VPC connector" resource — just a security-group rule to reach RDS).

## One-time setup
1. Install Docker Desktop, the AWS CLI, and `jq`; run `aws configure` (or SSO) with
   an account that can use ECR/ECS/EC2(security groups)/IAM.
2. Create the two Express Mode IAM roles (console steps in this repo's deploy
   history, or see the AWS docs for `create-express-gateway-service`):
   - `flowtick-ecs-execution-role` — trusts `ecs-tasks.amazonaws.com`, policy
     `AmazonECSTaskExecutionRolePolicy`.
   - `flowtick-ecs-infra-role` — trusts `ecs.amazonaws.com`, policy
     `AmazonECSInfrastructureRoleforExpressGatewayServices`.
3. Set up Postgres. RDS (`db.t4g.micro`, private, default VPC) is the AWS-native
   cost-friendly option (~$15-18/mo, no free tier on an existing account) — or use
   an external host (Neon/Supabase) for zero extra AWS spend. Either way it must be
   a *direct* (non-pooled) connection — this app's realtime feature needs
   Postgres `LISTEN/NOTIFY`.
4. `cp deploy/.env.prod.example deploy/.env.prod` and fill it in (`DATABASE_URL`,
   Cognito pool/client IDs + region, VAPID keys via `npx web-push generate-vapid-keys`).
5. Run:
   ```
   EXECUTION_ROLE_ARN=arn:aws:iam::<acct>:role/flowtick-ecs-execution-role \
   INFRASTRUCTURE_ROLE_ARN=arn:aws:iam::<acct>:role/flowtick-ecs-infra-role \
   bash deploy/deploy.sh
   ```
   Creates the ECR repo, builds/pushes the image, creates the Express Mode service
   (0.25 vCPU / 512 MB, 1 task, health check `/healthz`, public subnets so no NAT
   Gateway is needed).
6. If using RDS: find the service's auto-created security group (ECS console →
   service → Networking) and add an inbound rule on the RDS security group allowing
   PostgreSQL/5432 from it.
7. Copy the service's AWS-provided HTTPS URL (ECS console → service → Networking),
   add `<url>/auth/callback` to the Cognito app client's callback URLs, set `APP_URL`
   in `deploy/.env.prod` to that URL, then rerun the command from step 5 once.

## Every deploy after that
```
EXECUTION_ROLE_ARN=... INFRASTRUCTURE_ROLE_ARN=... bash deploy/deploy.sh
```
Builds → pushes → `update-express-gateway-service`. Rollback = `git checkout <old-sha> && bash deploy/deploy.sh` (same env vars).

## CI (optional, when the repo gets a GitHub remote)
`.github/workflows/ci.yml` runs lint/typecheck/test on every push. The deploy job is disabled until you add an OIDC role ARN — see comments in the workflow.
