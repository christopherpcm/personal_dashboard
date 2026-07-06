/**
 * Serve the built frontend (apps/web/dist) with SPA fallback — ONLY if the
 * directory exists (apps/web is built in a parallel worktree and may be
 * absent here; the API must still boot).
 */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Hono } from 'hono';
import { serveStatic } from '@hono/node-server/serve-static';
import { envelope } from './errors';
import type { AppEnv } from './types';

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
