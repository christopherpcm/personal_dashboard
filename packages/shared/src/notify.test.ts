import { describe, expect, it } from 'vitest';
import {
  DEFAULT_EMAIL_PREFS,
  NOTIFICATION_TYPES,
  normalizeEmailPrefs,
  type EmailPrefs,
} from './notify';

describe('NOTIFICATION_TYPES', () => {
  it('includes the six notification type strings', () => {
    expect(NOTIFICATION_TYPES).toEqual([
      'mention',
      'task.assigned',
      'reminder',
      'digest',
      'project.added',
      'invite',
    ]);
  });
});

describe('normalizeEmailPrefs', () => {
  it('returns all-true defaults for an empty object', () => {
    expect(normalizeEmailPrefs({})).toEqual(DEFAULT_EMAIL_PREFS);
  });

  it('merges a partial email sub-object under the { email } wrapper', () => {
    const prefs = normalizeEmailPrefs({ email: { digest: false } });
    expect(prefs.digest).toBe(false);
    expect(prefs).toEqual({ ...DEFAULT_EMAIL_PREFS, digest: false });
  });

  it('accepts the email sub-object passed directly', () => {
    const prefs = normalizeEmailPrefs({ reminders: false, mentions: false });
    expect(prefs.reminders).toBe(false);
    expect(prefs.mentions).toBe(false);
    expect(prefs).toEqual({ ...DEFAULT_EMAIL_PREFS, reminders: false, mentions: false });
  });

  it('coerces only boolean fields and ignores junk values', () => {
    const prefs = normalizeEmailPrefs({
      email: { enabled: 'yes', reminders: 1, digest: false, bogus: 'x' },
    } as unknown);
    expect(prefs).toEqual({ ...DEFAULT_EMAIL_PREFS, digest: false });
    expect('bogus' in prefs).toBe(false);
  });

  it('degrades garbage / non-object input to defaults', () => {
    const expected: EmailPrefs = { ...DEFAULT_EMAIL_PREFS };
    expect(normalizeEmailPrefs(null)).toEqual(expected);
    expect(normalizeEmailPrefs(undefined)).toEqual(expected);
    expect(normalizeEmailPrefs('nope')).toEqual(expected);
    expect(normalizeEmailPrefs(42)).toEqual(expected);
    expect(normalizeEmailPrefs({ email: null })).toEqual(expected);
  });

  it('returns a fresh object (not the shared DEFAULT reference)', () => {
    const prefs = normalizeEmailPrefs({});
    expect(prefs).not.toBe(DEFAULT_EMAIL_PREFS);
  });
});
