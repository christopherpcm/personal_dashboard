/**
 * Email templates for the six notification events (plan.md Task 2).
 *
 * Every render fn is pure (no I/O) and returns `{ subject, html, text }`.
 * HTML uses inline CSS only (email clients strip <style>/external CSS) and a
 * shared header/footer. A `deep link` button points back into the SPA and,
 * except for the transactional invite, the footer carries an `unsubscribeUrl`
 * (CAN-SPAM). The invite embeds an `acceptUrl` instead. Callers build those
 * URLs (the token signer lives in unsubscribeToken.ts — no import here, so no
 * cycle).
 */

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

const BRAND = 'FlowTick';

/** Minimal HTML escaping for values interpolated into the templates. */
function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

interface ShellOptions {
  heading: string;
  /** Body paragraphs (already-escaped or safe literal HTML fragments). */
  bodyHtml: string;
  ctaLabel: string;
  ctaUrl: string;
  /** Present on every template except the invite. */
  unsubscribeUrl?: string;
}

/** Shared inline-CSS HTML shell: header, card body, CTA button, footer. */
function htmlShell(opts: ShellOptions): string {
  const footerManage = opts.unsubscribeUrl
    ? `<p style="margin:16px 0 0;font-size:12px;color:#94a3b8;">
         You're receiving this because you have ${BRAND} notifications on.
         <a href="${esc(opts.unsubscribeUrl)}" style="color:#94a3b8;text-decoration:underline;">Unsubscribe from these emails</a>.
       </p>`
    : '';
  return `<!-- ${BRAND} email -->
<div style="margin:0;padding:24px 0;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;margin:0 auto;">
    <tr><td style="padding:0 24px 12px;">
      <span style="font-size:18px;font-weight:700;color:#4f46e5;">${BRAND}</span>
    </td></tr>
    <tr><td style="background:#ffffff;border-radius:12px;padding:28px 24px;border:1px solid #e2e8f0;">
      <h1 style="margin:0 0 12px;font-size:20px;line-height:1.3;color:#0f172a;">${esc(opts.heading)}</h1>
      <div style="font-size:15px;line-height:1.5;color:#334155;">${opts.bodyHtml}</div>
      <div style="margin:24px 0 4px;">
        <a href="${esc(opts.ctaUrl)}" style="display:inline-block;background:#4f46e5;color:#ffffff;text-decoration:none;font-size:15px;font-weight:600;padding:11px 20px;border-radius:8px;">${esc(opts.ctaLabel)}</a>
      </div>
    </td></tr>
    <tr><td style="padding:16px 24px 0;">
      <p style="margin:0;font-size:12px;color:#94a3b8;">© ${BRAND}</p>
      ${footerManage}
    </td></tr>
  </table>
</div>`;
}

/** Plain-text alternative with the same content + links. */
function textShell(lines: string[], ctaLabel: string, ctaUrl: string, unsubscribeUrl?: string): string {
  const parts = [...lines, '', `${ctaLabel}: ${ctaUrl}`];
  if (unsubscribeUrl) {
    parts.push('', `Unsubscribe from these emails: ${unsubscribeUrl}`);
  }
  parts.push('', `— ${BRAND}`);
  return parts.join('\n');
}

// ---------------------------------------------------------------------------
// Reminder
// ---------------------------------------------------------------------------

export interface ReminderEmailData {
  taskTitle: string;
  /** Human-readable due/remind time (already formatted by the caller). */
  whenText?: string;
  appUrl: string;
  /** SPA path to the task (e.g. `/tasks/<id>`). */
  taskPath: string;
  unsubscribeUrl: string;
}

export function renderReminderEmail(data: ReminderEmailData): RenderedEmail {
  const url = `${data.appUrl}${data.taskPath}`;
  const when = data.whenText ? ` — ${data.whenText}` : '';
  const subject = `Reminder: ${data.taskTitle}`;
  const html = htmlShell({
    heading: 'Task reminder',
    bodyHtml: `<p style="margin:0 0 8px;"><strong>${esc(data.taskTitle)}</strong>${esc(when)}</p>`,
    ctaLabel: 'Open task',
    ctaUrl: url,
    unsubscribeUrl: data.unsubscribeUrl,
  });
  const text = textShell(
    [`Task reminder`, `${data.taskTitle}${when}`],
    'Open task',
    url,
    data.unsubscribeUrl,
  );
  return { subject, html, text };
}

// ---------------------------------------------------------------------------
// Daily digest
// ---------------------------------------------------------------------------

export interface DigestEmailData {
  dueToday: number;
  overdue: number;
  appUrl: string;
  unsubscribeUrl: string;
}

export function renderDigestEmail(data: DigestEmailData): RenderedEmail {
  const url = `${data.appUrl}/today`;
  const subject = `Plan your day — ${data.dueToday} due today`;
  const bodyHtml = `<p style="margin:0 0 8px;">Here's your day at a glance:</p>
    <ul style="margin:0;padding-left:20px;">
      <li><strong>${data.dueToday}</strong> due today</li>
      <li><strong>${data.overdue}</strong> overdue</li>
    </ul>`;
  const html = htmlShell({
    heading: 'Plan your day',
    bodyHtml,
    ctaLabel: 'View today',
    ctaUrl: url,
    unsubscribeUrl: data.unsubscribeUrl,
  });
  const text = textShell(
    ['Plan your day', `${data.dueToday} due today`, `${data.overdue} overdue`],
    'View today',
    url,
    data.unsubscribeUrl,
  );
  return { subject, html, text };
}

// ---------------------------------------------------------------------------
// Assigned to you
// ---------------------------------------------------------------------------

export interface AssignedEmailData {
  taskTitle: string;
  assignerName: string;
  projectName?: string;
  appUrl: string;
  taskPath: string;
  unsubscribeUrl: string;
}

export function renderAssignedEmail(data: AssignedEmailData): RenderedEmail {
  const url = `${data.appUrl}${data.taskPath}`;
  const where = data.projectName ? ` in ${data.projectName}` : '';
  const subject = `${data.assignerName} assigned you: ${data.taskTitle}`;
  const html = htmlShell({
    heading: 'You were assigned a task',
    bodyHtml: `<p style="margin:0;"><strong>${esc(data.assignerName)}</strong> assigned you
      <strong>${esc(data.taskTitle)}</strong>${esc(where)}.</p>`,
    ctaLabel: 'Open task',
    ctaUrl: url,
    unsubscribeUrl: data.unsubscribeUrl,
  });
  const text = textShell(
    [`${data.assignerName} assigned you a task`, `${data.taskTitle}${where}`],
    'Open task',
    url,
    data.unsubscribeUrl,
  );
  return { subject, html, text };
}

// ---------------------------------------------------------------------------
// @mention in a comment
// ---------------------------------------------------------------------------

export interface MentionEmailData {
  taskTitle: string;
  mentionerName: string;
  commentSnippet: string;
  appUrl: string;
  taskPath: string;
  unsubscribeUrl: string;
}

export function renderMentionEmail(data: MentionEmailData): RenderedEmail {
  const url = `${data.appUrl}${data.taskPath}`;
  const subject = `${data.mentionerName} mentioned you on ${data.taskTitle}`;
  const html = htmlShell({
    heading: 'You were mentioned',
    bodyHtml: `<p style="margin:0 0 8px;"><strong>${esc(data.mentionerName)}</strong> mentioned you on
      <strong>${esc(data.taskTitle)}</strong>:</p>
      <blockquote style="margin:0;padding:8px 12px;border-left:3px solid #e2e8f0;color:#475569;">${esc(data.commentSnippet)}</blockquote>`,
    ctaLabel: 'View comment',
    ctaUrl: url,
    unsubscribeUrl: data.unsubscribeUrl,
  });
  const text = textShell(
    [`${data.mentionerName} mentioned you on ${data.taskTitle}`, `"${data.commentSnippet}"`],
    'View comment',
    url,
    data.unsubscribeUrl,
  );
  return { subject, html, text };
}

// ---------------------------------------------------------------------------
// Added to a project
// ---------------------------------------------------------------------------

export interface ProjectAddedEmailData {
  projectName: string;
  adderName: string;
  appUrl: string;
  /** SPA path to the project (e.g. `/projects/<id>`). */
  projectPath: string;
  unsubscribeUrl: string;
}

export function renderProjectAddedEmail(data: ProjectAddedEmailData): RenderedEmail {
  const url = `${data.appUrl}${data.projectPath}`;
  const subject = `You were added to ${data.projectName}`;
  const html = htmlShell({
    heading: 'Added to a project',
    bodyHtml: `<p style="margin:0;"><strong>${esc(data.adderName)}</strong> added you to
      <strong>${esc(data.projectName)}</strong>.</p>`,
    ctaLabel: 'Open project',
    ctaUrl: url,
    unsubscribeUrl: data.unsubscribeUrl,
  });
  const text = textShell(
    [`${data.adderName} added you to ${data.projectName}`],
    'Open project',
    url,
    data.unsubscribeUrl,
  );
  return { subject, html, text };
}

// ---------------------------------------------------------------------------
// Workspace invite (transactional — no unsubscribe; has an accept link)
// ---------------------------------------------------------------------------

export interface InviteEmailData {
  workspaceName: string;
  inviterName: string;
  /** Full accept URL (built by the caller). */
  acceptUrl: string;
}

export function renderInviteEmail(data: InviteEmailData): RenderedEmail {
  const subject = `${data.inviterName} invited you to ${data.workspaceName} on ${BRAND}`;
  const html = htmlShell({
    heading: `Join ${data.workspaceName}`,
    bodyHtml: `<p style="margin:0;"><strong>${esc(data.inviterName)}</strong> invited you to collaborate in
      <strong>${esc(data.workspaceName)}</strong> on ${BRAND}.</p>`,
    ctaLabel: 'Accept invitation',
    ctaUrl: data.acceptUrl,
  });
  const text = textShell(
    [`${data.inviterName} invited you to ${data.workspaceName} on ${BRAND}.`],
    'Accept invitation',
    data.acceptUrl,
  );
  return { subject, html, text };
}
