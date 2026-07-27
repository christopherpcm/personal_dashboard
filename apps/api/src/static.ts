/**
 * Serve the built frontend (apps/web/dist) with SPA fallback — ONLY if the
 * directory exists (apps/web is built in a parallel worktree and may be
 * absent here; the API must still boot).
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Hono } from 'hono';
import { serveStatic } from '@hono/node-server/serve-static';
import { envelope } from './errors';
import type { AppEnv } from './types';

/**
 * SHA-256 CSP source hashes for every inline <script> in the built index.html.
 *
 * The SPA ships one inline script (the pre-paint theme read, which must run
 * before first paint to avoid a dark->light flash, so it cannot move into the
 * bundle). A strict script-src therefore needs either a per-request nonce —
 * impossible here, because serveStatic serves index.html for `/` without
 * passing through our handler — or a hash. Deriving the hash from the actual
 * file at boot means editing that script can never silently break the page:
 * the CSP follows the content automatically. Returns [] when there's no build.
 */
export function inlineScriptHashes(webDistDir: string): string[] {
  const indexPath = path.join(webDistDir, 'index.html');
  if (!existsSync(indexPath)) return [];
  const html = readFileSync(indexPath, 'utf8');
  const hashes: string[] = [];
  // Only scripts with NO src attribute carry inline content worth hashing.
  const re = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;
  for (const m of html.matchAll(re)) {
    const body = m[1];
    if (body === undefined || body.trim() === '') continue;
    hashes.push(`'sha256-${createHash('sha256').update(body, 'utf8').digest('base64')}'`);
  }
  return hashes;
}

export function mountStaticFrontend(app: Hono<AppEnv>, webDistDir: string): void {
  if (!existsSync(path.join(webDistDir, 'index.html'))) {
    console.log(`[api] no web build at ${webDistDir} — serving API only`);
    return;
  }

  // @hono/node-server serveStatic roots are relative to process.cwd()
  const relRoot = path.relative(process.cwd(), webDistDir).split(path.sep).join('/');
  app.use('*', serveStatic({ root: relRoot }));

  // SPA fallback for non-/v1 GETs
  app.get('*', async (c) => {
    if (c.req.path.startsWith('/v1')) {
      return c.json(envelope('not_found', 'Route not found'), 404);
    }
    const html = await readFile(path.join(webDistDir, 'index.html'), 'utf8');
    return c.html(html);
  });

  console.log(`[api] serving frontend from ${webDistDir} (SPA fallback enabled)`);
}
