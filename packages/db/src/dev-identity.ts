import { createHash } from 'node:crypto';

/**
 * Deterministic dev-mode Cognito-sub substitute: "dev-" + short hash of the
 * (lowercased) email. Shared by the DevVerifier token contract and the seed
 * script so `POST /v1/dev/login` with a seeded email lands on the seeded user.
 */
export function devSubForEmail(email: string): string {
  const digest = createHash('sha256').update(email.trim().toLowerCase()).digest('hex');
  return `dev-${digest.slice(0, 16)}`;
}
