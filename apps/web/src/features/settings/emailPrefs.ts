/**
 * Email-notification preferences: wire types + `/v1/me/prefs` bindings, mirroring
 * the auto-schedule prefs plumbing (same endpoint, different sub-key). The web app
 * is intentionally decoupled from @flowtick/shared, so `EmailPrefs` is a hand-kept
 * mirror of the shared type. All fields default true once email is configured.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { apiFetch } from '../../lib/api/client';

export interface EmailPrefs {
  /** Master switch for all (non-transactional) email delivery. */
  enabled: boolean;
  reminders: boolean;
  digest: boolean;
  assignments: boolean;
  mentions: boolean;
  projectAdds: boolean;
}

export const DEFAULT_EMAIL_PREFS: EmailPrefs = {
  enabled: true,
  reminders: true,
  digest: true,
  assignments: true,
  mentions: true,
  projectAdds: true,
};

export async function getEmailPrefs(): Promise<EmailPrefs> {
  const res = await apiFetch<{ email: EmailPrefs }>('/v1/me/prefs');
  return res.email;
}

export async function updateEmailPrefs(prefs: EmailPrefs): Promise<EmailPrefs> {
  const res = await apiFetch<{ email: EmailPrefs }>('/v1/me/prefs', {
    method: 'PATCH',
    body: { email: prefs },
  });
  return res.email;
}

const PREFS_KEY = ['emailPrefs'] as const;

export function useEmailPrefs() {
  return useQuery({
    queryKey: PREFS_KEY,
    queryFn: getEmailPrefs,
    retry: false,
    staleTime: 30_000,
  });
}

export function useUpdateEmailPrefs() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (prefs: EmailPrefs) => updateEmailPrefs(prefs),
    onSuccess: (next) => {
      qc.setQueryData(PREFS_KEY, next);
    },
  });
}
