# Email notifications (SES) + custom domain

## Problem

FlowTick has a working notification subsystem — in-app (bell + SSE) and Web
Push (VAPID-gated) — with a per-minute reminder dispatch and a daily digest
job (`apps/api/src/jobs/notifyJobs.ts`). The channel enum is
`['inapp', 'push']`. There is **no email channel** and only two notification
events (reminder, digest). Users want email delivery and a broader set of
team-relevant notifications, sent from a branded domain.

## Scope

Two workstreams, related but separable:

**A. Email-notification feature (code):** add `email` as a delivery channel,
add four new notification events, per-user preferences, and an SES-backed
email service that mirrors the existing `pushService.ts`.

**B. Infra/ops (AWS console + DNS, user-performed with guidance):** verify the
sender domain in SES, request SES production access, and point
`flowtick.pcmtech.com` at the app (custom domain) — DNS records added at the
external provider that hosts `pcmtech.com`.

## Notification catalog (events → channels)

| Event | in-app | push | email | Status |
|---|---|---|---|---|
| Task reminder (user-set remind-at) | ✓ | ✓ | ✓ | exists; add email |
| Daily digest ("N due today / M overdue") | ✓ | ✓ | ✓ | exists; add email |
| Assigned to you | ✓ | ✓ | ✓ | new event |
| @mentioned in a comment | ✓ | ✓ | ✓ | new event |
| Added to a project | ✓ | ✓ | ✓ | new event |
| Workspace invite | — | — | ✓ | new; email-only (recipient isn't a member yet) |

Each event, when it fires, writes an in-app notification row + publishes the
existing SSE `notification.created` event, then dispatches to push and/or email
per the recipient's preferences. This mirrors the current reminder/digest flow
exactly — email is a third branch next to the existing `sendPushToUser` call,
not a separate pipeline.

## Delivery: SES via AWS SDK

`apps/api/src/notify/emailService.ts`, structured as a direct parallel to
`pushService.ts`:
- `configureEmailService({ region, fromAddress, replyTo })` called once at boot
  from env (`SES_REGION`, `EMAIL_FROM`, optional `EMAIL_REPLY_TO`). Missing env
  → email silently disabled (no-op), exactly like push when VAPID is unset.
  Tests inject a mock `send` via the same config seam.
- `sendEmailToUser(db, userId, message)` — looks up `users.email`, checks the
  user's email prefs + per-event toggle, renders the template, sends.
- Transport: `@aws-sdk/client-sesv2` `SendEmailCommand`.

**Documented architecture exception:** CLAUDE.md states "no AWS SDKs at
runtime." This feature deliberately adds `@aws-sdk/client-sesv2` at runtime for
SES. The exception is recorded here and must be noted in CLAUDE.md when built.
(The runtime still makes zero *other* AWS calls; only outbound email.)

## Preferences

Stored in `users.prefs.email` (jsonb, already the prefs home):
```
email: {
  enabled: boolean,          // global email off-switch (default true)
  reminders: boolean,        // default true
  digest: boolean,           // default true (reuses existing digestHour)
  assignments: boolean,      // default true
  mentions: boolean,         // default true
  projectAdds: boolean,      // default true
}
```
Workspace invites ignore these toggles (transactional, always sent). Settings
UI gets an "Email notifications" section with these switches. Every email
includes a one-click **unsubscribe / manage-notifications** link (CAN-SPAM):
a signed, no-auth token URL that flips the relevant toggle off.

## Idempotency & safety

- Reuse the existing `dispatched_at` claim pattern (UPDATE … WHERE
  dispatched_at IS NULL … RETURNING) so a deploy-overlap second instance never
  double-sends — for reminders this already exists; new event types get the
  same guard on their notification rows.
- Email send failures are logged, never thrown (a bounce must not fail the
  request that triggered it). Hard bounces/complaints: out of scope for v1
  (SES handles suppression list automatically); revisit if volume grows.

## Templates

Small inline-CSS HTML (no external assets, email-client-safe), one template per
event plus a shared header/footer partial. Each has: a clear subject, a deep
link into the app (`${APP_URL}/...`), and the unsubscribe footer. Plain-text
alternative part for every email.

## Infra / ops (workstream B — user-performed, guided)

1. **SES sender identity:** verify `flowtick.pcmtech.com` (or
   `mail.flowtick.pcmtech.com`) in SES us-east-1 → add the 3 DKIM CNAME records
   + MAIL FROM MX/TXT at the external DNS provider. Sender:
   `notifications@flowtick.pcmtech.com`.
2. **SES production access:** submit the "move out of sandbox" request (until
   then SES can only send to verified addresses).
3. **App custom domain:** ACM cert for `flowtick.pcmtech.com` (DNS-validated),
   point the domain at the ECS Express ALB (CNAME/ALIAS), attach the cert to
   the ALB listener, then update Cognito callback/logout URLs, `APP_URL`, and
   `VITE_COGNITO_AUTHORITY`/callback to the new domain.

**Cost:** SES ~$0.10 / 1,000 emails; ACM cert free. Negligible.

## Testing

- `emailService` unit tests with a mock send seam (mirror pushService tests):
  disabled-when-unconfigured, respects per-event prefs, renders template,
  swallows send errors.
- Integration: each new event type writes the in-app notification AND triggers
  an email send (mock) when the pref is on, and does NOT when off; workspace
  invite always emails.
- Idempotency: double-run of a dispatch job sends once.

## Out of scope (v1)

- Bounce/complaint webhooks + SNS handling (SES auto-suppression is enough to start).
- Digest scheduling changes (reuses existing `digestHour`).
- SMS / other channels.
- Rich per-workspace email branding.
