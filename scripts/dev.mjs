#!/usr/bin/env node
/**
 * Cross-platform dev entry (`pnpm dev`), no Docker required:
 *  1. ensures a dev Postgres — embedded-postgres on :5433 unless DATABASE_URL
 *     is already set (then that server is used as-is),
 *  2. migrates + seeds (idempotent),
 *  3. runs the API in watch mode,
 *  4. runs the web dev server too IF apps/web exists (built in a parallel
 *     worktree — tolerate its absence).
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Load a root .env if present (e.g. COGNITO_* for testing SSO locally) —
// tsx/node don't do this automatically. No-op if the file or the API is absent.
const rootEnvPath = path.join(root, '.env');
if (existsSync(rootEnvPath) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(rootEnvPath);
}

const DEV_DB_URL = 'postgres://postgres:postgres@localhost:5433/flowtick';
const databaseUrl = process.env.DATABASE_URL ?? DEV_DB_URL;
const useEmbedded = !process.env.DATABASE_URL;

const children = [];
let shuttingDown = false;

function run(name, args, opts = {}) {
  const child = spawn('pnpm', args, {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, DATABASE_URL: databaseUrl, ...opts.env },
  });
  children.push(child);
  child.on('exit', (code) => {
    if (!shuttingDown && opts.critical) {
      console.error(`[dev] ${name} exited with code ${code} — shutting down`);
      shutdown(code ?? 1);
    }
  });
  return child;
}

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (!child.killed) child.kill('SIGINT');
  }
  setTimeout(() => process.exit(code), 1500);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

function waitForPort(port, host, timeoutMs = 60_000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const socket = net.connect(port, host);
      socket.once('connect', () => {
        socket.end();
        resolve();
      });
      socket.once('error', () => {
        socket.destroy();
        if (Date.now() - started > timeoutMs) {
          reject(new Error(`timed out waiting for ${host}:${port}`));
        } else {
          setTimeout(attempt, 500);
        }
      });
    };
    attempt();
  });
}

function runOnce(name, args) {
  return new Promise((resolve, reject) => {
    const child = spawn('pnpm', args, {
      cwd: root,
      stdio: 'inherit',
      shell: process.platform === 'win32',
      env: { ...process.env, DATABASE_URL: databaseUrl },
    });
    child.on('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`${name} exited with ${code}`)),
    );
  });
}

async function main() {
  if (useEmbedded) {
    console.log('[dev] starting embedded Postgres on :5433 (no Docker needed)…');
    run('dev-db', ['--filter', '@flowtick/db', 'run', 'dev-db'], { critical: true });
    await waitForPort(5433, '127.0.0.1');
  } else {
    console.log(`[dev] using external DATABASE_URL`);
  }

  console.log('[dev] migrating + seeding (idempotent)…');
  // Postgres accepts TCP during crash recovery but rejects logins (57P03),
  // so a port check alone isn't "ready" — retry the seed a few times.
  for (let attempt = 1; ; attempt++) {
    try {
      await runOnce('seed', ['--filter', '@flowtick/db', 'run', 'seed']);
      break;
    } catch (err) {
      if (attempt >= 5) throw err;
      console.log(`[dev] seed failed (attempt ${attempt}/5), retrying in 2s…`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }

  console.log('[dev] starting API (tsx watch)…');
  run('api', ['--filter', '@flowtick/api', 'run', 'dev'], { critical: true });

  if (existsSync(path.join(root, 'apps', 'web', 'package.json'))) {
    console.log('[dev] starting web dev server…');
    run('web', ['--filter', 'web', 'run', 'dev']);
  } else {
    console.log('[dev] apps/web not present in this worktree — API only');
  }
}

main().catch((err) => {
  console.error('[dev] failed:', err);
  shutdown(1);
});
