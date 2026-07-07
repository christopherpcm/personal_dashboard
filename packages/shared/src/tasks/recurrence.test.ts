import { describe, expect, it } from 'vitest';
import {
  advanceDueDate,
  buildRule,
  expandOccurrences,
  isValidRrule,
  nextOccurrenceAfter,
  occurrenceDateKey,
  withUtcTimeOfDay,
} from './recurrence';

const at = (iso: string) => new Date(iso);

describe('rrule helpers', () => {
  it('accepts bare and RRULE:-prefixed rule text', () => {
    expect(isValidRrule('FREQ=DAILY')).toBe(true);
    expect(isValidRrule('RRULE:FREQ=WEEKLY;BYDAY=MO')).toBe(true);
    expect(isValidRrule('FREQ=BOGUS')).toBe(false);
    expect(isValidRrule('not a rule at all !!!')).toBe(false);
  });

  it('buildRule anchors at dtstart', () => {
    const rule = buildRule('FREQ=DAILY', at('2026-07-01T09:00:00.000Z'));
    expect(rule.options.dtstart.toISOString()).toBe('2026-07-01T09:00:00.000Z');
  });

  it('expandOccurrences returns occurrences inside the window, inclusive', () => {
    const dates = expandOccurrences(
      'FREQ=DAILY',
      at('2026-07-01T09:00:00.000Z'),
      at('2026-07-01T00:00:00.000Z'),
      at('2026-07-03T23:59:59.999Z'),
    );
    expect(dates.map((d) => d.toISOString())).toEqual([
      '2026-07-01T09:00:00.000Z',
      '2026-07-02T09:00:00.000Z',
      '2026-07-03T09:00:00.000Z',
    ]);
  });

  it('expandOccurrences respects COUNT and the limit cap', () => {
    const dates = expandOccurrences(
      'FREQ=DAILY;COUNT=2',
      at('2026-07-01T09:00:00.000Z'),
      at('2026-06-01T00:00:00.000Z'),
      at('2026-08-01T00:00:00.000Z'),
    );
    expect(dates).toHaveLength(2);

    const capped = expandOccurrences(
      'FREQ=DAILY',
      at('2026-07-01T09:00:00.000Z'),
      at('2026-07-01T00:00:00.000Z'),
      at('2027-07-01T00:00:00.000Z'),
      5,
    );
    expect(capped).toHaveLength(5);
  });

  it('nextOccurrenceAfter is strictly after and null when exhausted', () => {
    const next = nextOccurrenceAfter(
      'FREQ=WEEKLY;BYDAY=MO',
      at('2026-07-06T09:00:00.000Z'), // a Monday
      at('2026-07-06T09:00:00.000Z'),
    );
    expect(next?.toISOString()).toBe('2026-07-13T09:00:00.000Z');

    const exhausted = nextOccurrenceAfter(
      'FREQ=DAILY;COUNT=1',
      at('2026-07-01T09:00:00.000Z'),
      at('2026-07-01T09:00:00.000Z'),
    );
    expect(exhausted).toBeNull();
  });

  it('occurrenceDateKey / withUtcTimeOfDay', () => {
    expect(occurrenceDateKey(at('2026-07-06T23:30:00.000Z'))).toBe('2026-07-06');
    const merged = withUtcTimeOfDay(at('2026-07-10T22:15:00.000Z'), at('2026-07-01T09:30:00.000Z'));
    expect(merged.toISOString()).toBe('2026-07-10T09:30:00.000Z');
  });
});

describe('advanceDueDate — repeat_from=due', () => {
  it('advances along the rule chain from the acted-on occurrence', () => {
    const next = advanceDueDate({
      rruleText: 'FREQ=DAILY',
      repeatFrom: 'due',
      dueAt: at('2026-07-06T09:00:00.000Z'),
      occurrence: at('2026-07-06T09:00:00.000Z'),
      completedAt: at('2026-07-06T22:45:00.000Z'), // completion time ignored
    });
    expect(next?.toISOString()).toBe('2026-07-07T09:00:00.000Z');
  });

  it('skips occurrence dates that are already completed/skipped', () => {
    const next = advanceDueDate({
      rruleText: 'FREQ=DAILY',
      repeatFrom: 'due',
      dueAt: at('2026-07-06T09:00:00.000Z'),
      occurrence: at('2026-07-06T09:00:00.000Z'),
      completedAt: at('2026-07-06T09:05:00.000Z'),
      excludedDateKeys: new Set(['2026-07-07', '2026-07-08']),
    });
    expect(next?.toISOString()).toBe('2026-07-09T09:00:00.000Z');
  });

  it('returns null when the rule is exhausted (ends after N)', () => {
    const next = advanceDueDate({
      rruleText: 'FREQ=DAILY;COUNT=1',
      repeatFrom: 'due',
      dueAt: at('2026-07-06T09:00:00.000Z'),
      occurrence: at('2026-07-06T09:00:00.000Z'),
      completedAt: at('2026-07-06T10:00:00.000Z'),
    });
    expect(next).toBeNull();
  });

  it('weekly rules land on the next rule day, not +7 from completion', () => {
    const next = advanceDueDate({
      rruleText: 'FREQ=WEEKLY;BYDAY=MO',
      repeatFrom: 'due',
      dueAt: at('2026-07-06T09:00:00.000Z'), // Monday
      occurrence: at('2026-07-06T09:00:00.000Z'),
      completedAt: at('2026-07-09T12:00:00.000Z'), // completed late Thursday
    });
    expect(next?.toISOString()).toBe('2026-07-13T09:00:00.000Z');
  });
});

describe('advanceDueDate — repeat_from=completion', () => {
  it('re-anchors at the completion instant and keeps the due time-of-day', () => {
    const next = advanceDueDate({
      rruleText: 'FREQ=DAILY;INTERVAL=3',
      repeatFrom: 'completion',
      dueAt: at('2026-07-01T09:00:00.000Z'),
      occurrence: at('2026-07-01T09:00:00.000Z'),
      completedAt: at('2026-07-04T22:30:00.000Z'), // completed 3 days late
    });
    // 3 days after COMPLETION (not after due), at the original 09:00 due time.
    expect(next?.toISOString()).toBe('2026-07-07T09:00:00.000Z');
  });

  it('daily by-completion always lands strictly after the completion day', () => {
    const next = advanceDueDate({
      rruleText: 'FREQ=DAILY',
      repeatFrom: 'completion',
      dueAt: at('2026-07-01T09:00:00.000Z'),
      occurrence: at('2026-07-01T09:00:00.000Z'),
      completedAt: at('2026-07-01T10:00:00.000Z'), // completed same day
    });
    expect(next?.toISOString()).toBe('2026-07-02T09:00:00.000Z');
  });
});
