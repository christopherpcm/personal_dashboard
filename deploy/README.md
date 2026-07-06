# Deploying FlowTick

Total AWS footprint: **Cognito (existing) + App Runner + ECR**. No CDK/CloudFormation — one script.

## One-time setup
1. Install Docker Desktop and the AWS CLI; run `aws configure` (or SSO) with an account that can use ECR/App Runner/IAM.
2. `cp deploy/.env.prod.example deploy/.env.prod` and fill it in:
   - `DATABASE_URL` — any hosted Postgres (Neon/Supabase = zero extra AWS; RDS/Aurora later needs a one-time VPC connector).
   - Cognito pool/client IDs + region.
   - VAPID keys: `npx web-push generate-vapid-keys`.
3. `bash deploy/deploy.sh` — creates ECR repo, builds/pushes the image, creates the App Runner service (min 1 / max 1 instance, health check `/healthz`), prints the HTTPS URL.
4. In the Cognito app client, add callback/logout URL `https://<apprunner-url>/auth/callback` (keep `http://localhost:5173/auth/callback` for dev) and set `APP_URL` in `deploy/.env.prod` to the real URL, then rerun the script once.

## Every deploy after that
```
bash deploy/deploy.sh
```
Builds → pushes → `start-deployment`. Rollback = `git checkout <old-sha> && bash deploy/deploy.sh`.

## CI (optional, when the repo gets a GitHub remote)
`.github/workflows/ci.yml` runs lint/typecheck/test on every push. The deploy job is disabled until you add an OIDC role ARN — see comments in the workflow.
