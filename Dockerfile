# syntax=docker/dockerfile:1
# One image serves EVERYTHING (plan.md §13): built React frontend (static +
# SPA fallback), the /v1 API, and the SSE stream. The dev stage is used by
# docker-compose with mounted sources; the runtime stage is what deploys.

# --- base: node + pnpm ------------------------------------------------------
FROM node:22-slim AS base
ENV PNPM_HOME=/pnpm PATH="/pnpm:$PATH"
RUN corepack enable
WORKDIR /app

# --- deps: install the full workspace once ---------------------------------
FROM base AS deps
COPY pnpm-workspace.yaml package.json ./
COPY pnpm-lock.yaml ./
COPY packages/shared/package.json packages/shared/
COPY packages/db/package.json packages/db/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile

# --- dev: watch-mode API for docker-compose (sources are volume-mounted) ----
FROM deps AS dev
COPY . .
ENV NODE_ENV=development
EXPOSE 8080
CMD ["pnpm", "--filter", "@flowtick/api", "run", "dev"]

# --- build: web (Vite) + api (esbuild bundle) --------------------------------
FROM deps AS build
COPY . .
# pnpm's deps-status check wants a TTY to confirm reinstalling node_modules
# (triggered by the fresh COPY . . above); CI=true runs it non-interactively.
ENV CI=true
RUN pnpm --filter web run build \
 && pnpm --filter @flowtick/api run build

# --- runtime: slim image, migrate-then-serve on boot -------------------------
FROM node:22-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8080 \
    MIGRATIONS_DIR=/app/migrations \
    WEB_DIST_DIR=/app/public
# Ownership is set at COPY time so the running user can read the bundle but the
# image contains nothing it can rewrite.
COPY --from=build --chown=node:node /app/apps/api/dist ./dist
COPY --from=build --chown=node:node /app/packages/db/drizzle ./migrations
COPY --from=build --chown=node:node /app/apps/web/dist ./public
# Drop root (audit finding M-8): the process handles untrusted input, so an RCE
# should not begin with uid 0 in the container. `node` is the unprivileged user
# the official image already ships. 8080 is unprivileged, so nothing else changes.
USER node
EXPOSE 8080
# boot: advisory-locked drizzle migrate() runs inside the entrypoint (src/index.ts)
CMD ["node", "dist/index.js"]
