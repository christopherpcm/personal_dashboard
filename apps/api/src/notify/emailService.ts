/**
 * SES-backed email sender (plan.md Task 2) — mirrors notify/pushService.ts:
 * an env-gated singleton with a test seam. When SES_REGION / EMAIL_FROM are
 * unset, email is silently disabled (every send is a no-op that returns false),
 * exactly like Web Push without VAPID keys.
 *
 * Tests inject a mock sender via `configureEmailService({ send })`; the real
 * `send` builds a `SESv2Client` + `SendEmailCommand` from @aws-sdk/client-sesv2
 * (a DELIBERATE, documented exception to CLAUDE.md's "no AWS SDKs at runtime").
 *
 * Delivery NEVER throws: any failure is logged and swallowed (returns false).
 */
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { fromTemporaryCredentials } from '@aws-sdk/credential-providers';
import { normalizeEmailPrefs } from '@flowtick/shared';
import { findUserById, type Db } from '@flowtick/db';

/** The rendered message handed to the transport. */
export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export type EmailSendFn = (msg: EmailMessage) => Promise<unknown>;

/** Categories that map to a per-user toggle, plus the transactional `invite`. */
export type EmailCategory =
  | 'reminders'
  | 'digest'
  | 'assignments'
  | 'mentions'
  | 'projectAdds'
  | 'invite';

interface EmailServiceState {
  region: string | null;
  fromAddress: string | null;
  replyTo: string | null;
  send: EmailSendFn | null;
}

const state: EmailServiceState = {
  region: null,
  fromAddress: null,
  replyTo: null,
  send: null,
};

export interface ConfigureEmailOpts {
  region?: string | undefined;
  fromAddress?: string | undefined;
  replyTo?: string | undefined;
  /**
   * Cross-account role to assume for sending (STS AssumeRole). Set when the
   * verified SES identity lives in a DIFFERENT AWS account than this app —
   * the app's task role assumes this role, and sends run in the SES account's
   * context (its verified domain + production access). Unset → the client uses
   * the task's own ambient credentials (same-account SES).
   */
  roleArn?: string | undefined;
  /** Test seam: replaces the real SES SendEmailCommand transport. */
  send?: EmailSendFn;
}

/**
 * Configure from env (call once at boot) or from tests (mock `send`).
 * Missing region/fromAddress -> disabled (sends are no-ops).
 */
export function configureEmailService(opts: ConfigureEmailOpts): void {
  if (opts.send) {
    state.region = opts.region ?? null;
    state.fromAddress = opts.fromAddress ?? null;
    state.replyTo = opts.replyTo ?? null;
    state.send = opts.send;
    return;
  }
  if (!opts.region || !opts.fromAddress) {
    resetEmailService();
    return;
  }
  const region = opts.region;
  const fromAddress = opts.fromAddress;
  const replyTo = opts.replyTo ?? null;
  // Cross-account: assume the SES-account role for temporary send credentials.
  // Same-account (no roleArn): fall back to the task's ambient credentials.
  const credentials = opts.roleArn
    ? fromTemporaryCredentials({
        params: { RoleArn: opts.roleArn, RoleSessionName: 'flowtick-email' },
      })
    : undefined;
  const client = new SESv2Client(credentials ? { region, credentials } : { region });
  state.region = region;
  state.fromAddress = fromAddress;
  state.replyTo = replyTo;
  state.send = (msg) =>
    client.send(
      new SendEmailCommand({
        FromEmailAddress: fromAddress,
        Destination: { ToAddresses: [msg.to] },
        ...(replyTo ? { ReplyToAddresses: [replyTo] } : {}),
        Content: {
          Simple: {
            Subject: { Data: msg.subject, Charset: 'UTF-8' },
            Body: {
              Html: { Data: msg.html, Charset: 'UTF-8' },
              Text: { Data: msg.text, Charset: 'UTF-8' },
            },
          },
        },
      }),
    );
}

/** Reset to "disabled" (test isolation). */
export function resetEmailService(): void {
  state.region = null;
  state.fromAddress = null;
  state.replyTo = null;
  state.send = null;
}

export function isEmailEnabled(): boolean {
  return state.send !== null;
}

/**
 * Send `message` to the user `userId`, honoring their `users.prefs.email`
 * toggles. Sends only if email is enabled AND (category is `invite` OR the
 * master switch is on AND the per-category toggle is on). Never throws.
 * Returns whether an email was actually dispatched.
 */
export async function sendEmailToUser(
  db: Db,
  userId: string,
  message: { subject: string; html: string; text: string; category: EmailCategory },
): Promise<boolean> {
  if (!state.send) return false;
  try {
    const row = await findUserById(db, userId);
    if (!row?.email) return false;

    if (message.category !== 'invite') {
      const prefs = normalizeEmailPrefs(row.prefs);
      if (!prefs.enabled) return false;
      if (!prefs[message.category]) return false;
    }

    await state.send({
      to: row.email,
      subject: message.subject,
      html: message.html,
      text: message.text,
    });
    return true;
  } catch (err) {
    console.error('[email] send failed:', err);
    return false;
  }
}

/**
 * Send to a raw address (no user row yet — used by workspace invites). Respects
 * only `isEmailEnabled()`; there are no per-user toggles to consult. Never
 * throws; returns whether an email was dispatched.
 */
export async function sendEmailToAddress(
  email: string,
  message: { subject: string; html: string; text: string },
): Promise<boolean> {
  if (!state.send) return false;
  try {
    await state.send({
      to: email,
      subject: message.subject,
      html: message.html,
      text: message.text,
    });
    return true;
  } catch (err) {
    console.error('[email] send failed:', err);
    return false;
  }
}
