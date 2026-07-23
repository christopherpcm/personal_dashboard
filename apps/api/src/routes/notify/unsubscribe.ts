/**
 * Public unsubscribe route (plan.md Task 3) — UNAUTHENTICATED, mounted before
 * the Bearer-token middleware (like the SSE stream + calendar-sync callback).
 * An email footer link lands here as a plain top-level navigation with no auth
 * header; the signed token is what authenticates + identifies the request.
 *
 *   GET /v1/notify/unsubscribe?token=...
 *
 * Valid token -> flip that one email category off + a tiny confirmation page.
 * Missing/tampered/disabled token -> 400 HTML.
 */
import { Hono } from 'hono';
import { setEmailPref } from '@flowtick/db';
import { verifyUnsubscribeToken, type UnsubscribeCategory } from '../../notify/unsubscribeToken';
import type { AppDeps, AppEnv } from '../../types';

const CATEGORY_LABELS: Record<UnsubscribeCategory, string> = {
  reminders: 'task reminders',
  digest: 'the daily digest',
  assignments: 'task assignment',
  mentions: 'comment mention',
  projectAdds: 'project-added',
};

function page(title: string, body: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · FlowTick</title></head>
<body style="margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;background:#f1f5f9;color:#0f172a;">
  <div style="max-width:420px;margin:64px auto;padding:32px 24px;background:#fff;border:1px solid #e2e8f0;border-radius:12px;text-align:center;">
    <div style="font-size:18px;font-weight:700;color:#4f46e5;margin-bottom:16px;">FlowTick</div>
    <h1 style="font-size:20px;margin:0 0 8px;">${title}</h1>
    <p style="font-size:15px;line-height:1.5;color:#475569;margin:0;">${body}</p>
  </div>
</body></html>`;
}

export function unsubscribeRoute(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get('/notify/unsubscribe', async (c) => {
    const token = c.req.query('token');
    const verified = token ? verifyUnsubscribeToken(token) : null;
    if (!verified) {
      return c.html(
        page(
          'Link expired or invalid',
          'This unsubscribe link could not be verified. Manage your email preferences from Settings in the app instead.',
        ),
        400,
      );
    }

    await setEmailPref(deps.db, verified.userId, verified.category, false);
    const label = CATEGORY_LABELS[verified.category];
    return c.html(
      page(
        'Unsubscribed',
        `You'll no longer receive ${label} emails. You can turn them back on any time from Settings.`,
      ),
      200,
    );
  });

  return app;
}
