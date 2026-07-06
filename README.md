# FlowTick

Internal productivity + project-management web app (TickTick parity + team projects/sprints/KPIs).

**The build spec is [plan.md](plan.md) — read it first.** Architecture in one line: one container serves the React frontend + `/v1` API + SSE on one HTTPS URL; Postgres underneath; Cognito for auth; AWS footprint is exactly Cognito + App Runner + ECR.

## Monorepo

```
/apps/web        React frontend (built into the api image)
/apps/api        hono server: API + SSE + static frontend
/packages/shared Zod schemas, types, permissions
/packages/db     Drizzle schema, migrations, scoped queries
/deploy          deploy script (AWS CLI)
```

## Quick start

```
pnpm install
pnpm dev        # local dev (embedded Postgres if Docker isn't installed)
pnpm test
```
