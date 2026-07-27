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

/** Escape untrusted text before it goes into the confirmation page. */
function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function page(title: string, body: string, extraHtml = ''): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>${esc(title)} · FlowTick</title></head>
<body style="margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;background:#f1f5f9;color:#0f172a;">
  <div style="max-width:420px;margin:64px auto;padding:32px 24px;background:#fff;border:1px solid #e2e8f0;border-radius:12px;text-align:center;">
    <div style="font-size:18px;font-weight:700;color:#4f46e5;margin-bottom:16px;">FlowTick</div>
    <h1 style="font-size:20px;margin:0 0 8px;">${esc(title)}</h1>
    <p style="font-size:15px;line-height:1.5;color:#475569;margin:0;">${esc(body)}</p>
    ${extraHtml}
  </div>
</body></html>`;
}

/** The confirm button — a POST form, so only a human click mutates prefs. */
function confirmForm(token: string, label: string): string {
  return `<form method="POST" action="/v1/notify/unsubscribe" style="margin:24px 0 0;">
      <input type="hidden" name="token" value="${esc(token)}">
      <button type="submit" style="display:inline-block;background:#4f46e5;color:#fff;border:0;font-size:15px;font-weight:600;padding:11px 20px;border-radius:8px;cursor:pointer;">
        Unsubscribe from ${esc(label)} emails
      </button>
    </form>`;
}

export function unsubscribeRoute(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  const invalidPage = () =>
    page(
      'Link expired or invalid',
      'This unsubscribe link could not be verified, or it has expired. ' +
        'Manage your email preferences from Settings in the app instead.',
    );

  /**
   * GET only CONFIRMS — it must not mutate (audit finding M-6).
   *
   * Outlook Safe Links, Gmail's image/link proxies, corporate mail scanners and
   * browser prefetch all fetch link targets without a human involved. While
   * this route unsubscribed on GET, every one of those silently turned users'
   * notifications off — a live correctness bug as much as a security one.
   */
  app.get('/notify/unsubscribe', (c) => {
    const token = c.req.query('token');
    const verified = token ? verifyUnsubscribeToken(token) : null;
    if (!token || !verified) return c.html(invalidPage(), 400);

    const label = CATEGORY_LABELS[verified.category];
    return c.html(
      page(
        'Confirm unsubscribe',
        `Stop receiving ${label} emails from FlowTick?`,
        confirmForm(token, label),
      ),
      200,
    );
  });

  /** POST is what actually flips the pref. Idempotent. */
  app.post('/notify/unsubscribe', async (c) => {
    // The link's own token authenticates this; it arrives either as a form
    // field (the confirm button) or as the query param (API/curl callers).
    let token = c.req.query('token') ?? '';
    const contentType = c.req.header('content-type') ?? '';
    if (!token && contentType.includes('form')) {
      const form = await c.req.parseBody();
      const field = form['token'];
      if (typeof field === 'string') token = field;
    }
    const verified = token ? verifyUnsubscribeToken(token) : null;
    if (!verified) return c.html(invalidPage(), 400);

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
