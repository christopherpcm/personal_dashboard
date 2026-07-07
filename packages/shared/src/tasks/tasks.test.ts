import { describe, expect, it } from 'vitest';
import { filterRulesSchema } from './filterRules';
import { parseTaskView } from './schemas';
import { midpointSort, needsRebalance, rebalancedSortOrders } from './sortOrder';
import {
  endOfDayUtc,
  localTimeOfDayMs,
  startOfDayUtc,
  timeZoneOffsetMs,
  utcInstantForLocalDate,
} from './timeWindows';

describe('midpointSort / needsRebalance', () => {
  it('inserts between neighbors at the midpoint', () => {
    expect(midpointSort(1, 2)).toBe(1.5);
    expect(midpointSort(-4, 6)).toBe(1);
  });

  it('extends past the tail / before the head', () => {
    expect(midpointSort(7, null)).toBe(8);
    expect(midpointSort(null, 3)).toBe(2);
    expect(midpointSort(null, null)).toBe(0);
  });

  it('flags exhausted gaps for rebalance', () => {
    expect(needsRebalance(1, 1 + 1e-7)).toBe(true);
    expect(needsRebalance(1, 1.5)).toBe(false);
    expect(needsRebalance(null, 1)).toBe(false);
    expect(needsRebalance(1, null)).toBe(false);
  });

  it('rebalance renumbers evenly', () => {
    expect(rebalancedSortOrders(3)).toEqual([1, 2, 3]);
  });
});

describe('filterRulesSchema', () => {
  it('accepts a full AND rule set', () => {
    const rules = filterRulesSchema.parse({
      combinator: 'and',
      conditions: [
        { field: 'list', listIds: ['0b6f939c-6a52-4db3-9832-9098e094a983'] },
        { field: 'tag', tagIds: ['0b6f939c-6a52-4db3-9832-9098e094a984'] },
        { field: 'priority', priorities: ['high', 'med'] },
        { field: 'date', preset: 'next7' },
        { field: 'keyword', keyword: 'report' },
      ],
    });
    expect(rules.conditions).toHaveLength(5);
  });

  it('defaults combinator=and and conditions=[]', () => {
    expect(filterRulesSchema.parse({})).toEqual({ combinator: 'and', conditions: [] });
  });

  it('rejects unknown fields and empty keyword', () => {
    expect(
      filterRulesSchema.safeParse({ conditions: [{ field: 'sprint', ids: [] }] }).success,
    ).toBe(false);
    expect(
      filterRulesSchema.safeParse({ conditions: [{ field: 'keyword', keyword: '  ' }] }).success,
    ).toBe(false);
  });
});

describe('parseTaskView', () => {
  const id = '0b6f939c-6a52-4db3-9832-9098e094a983';

  it('parses simple views + defaults to all', () => {
    expect(parseTaskView('today')).toEqual({ kind: 'today' });
    expect(parseTaskView('next7')).toEqual({ kind: 'next7' });
    expect(parseTaskView('wontdo')).toEqual({ kind: 'wontdo' });
    expect(parseTaskView('assignee:me')).toEqual({ kind: 'assigneeMe' });
    expect(parseTaskView(undefined)).toEqual({ kind: 'all' });
  });

  it('parses parameterized views', () => {
    expect(parseTaskView(`list:${id}`)).toEqual({ kind: 'list', id });
    expect(parseTaskView(`tag:${id}`)).toEqual({ kind: 'tag', id });
    expect(parseTaskView(`filter:${id}`)).toEqual({ kind: 'filter', id });
  });

  it('rejects malformed views', () => {
    expect(parseTaskView('list:not-a-uuid')).toBeNull();
    expect(parseTaskView('bogus')).toBeNull();
    expect(parseTaskView('sprint:' + id)).toBeNull();
  });
});

describe('time windows', () => {
  const now = new Date('2026-07-06T20:00:00.000Z');

  it('UTC boundaries', () => {
    expect(startOfDayUtc('UTC', now).toISOString()).toBe('2026-07-06T00:00:00.000Z');
    expect(endOfDayUtc('UTC', now).toISOString()).toBe('2026-07-06T23:59:59.999Z');
    expect(endOfDayUtc('UTC', now, 7).toISOString()).toBe('2026-07-13T23:59:59.999Z');
  });

  it('respects the viewer timezone (Kolkata is UTC+5:30)', () => {
    expect(timeZoneOffsetMs('Asia/Kolkata', now)).toBe(5.5 * 3600 * 1000);
    // 20:00Z on Jul 6 is already Jul 7 in Kolkata -> local midnight Jul 7 = 18:30Z Jul 6
    expect(startOfDayUtc('Asia/Kolkata', now).toISOString()).toBe('2026-07-06T18:30:00.000Z');
    expect(endOfDayUtc('Asia/Kolkata', now).toISOString()).toBe('2026-07-07T18:29:59.999Z');
  });

  it('handles fixed-offset west-of-UTC zones', () => {
    // 20:00Z Jul 6 is 15:00 Jul 6 in New York (EDT, -4) -> local midnight = 04:00Z
    expect(startOfDayUtc('America/New_York', now).toISOString()).toBe('2026-07-06T04:00:00.000Z');
  });

  it('postpone helpers preserve the local time-of-day on the target date', () => {
    // Task due 20:00Z on May 1 = 01:30 May 2 in Kolkata -> local time 01:30.
    const oldDue = new Date('2026-05-01T20:00:00.000Z');
    const tod = localTimeOfDayMs('Asia/Kolkata', oldDue);
    expect(tod).toBe(1.5 * 3600 * 1000);
    // Land on local Jul 7 at 01:30 Kolkata = Jul 6 20:00Z.
    const moved = utcInstantForLocalDate('Asia/Kolkata', '2026-07-07', tod);
    expect(moved.toISOString()).toBe('2026-07-06T20:00:00.000Z');
    // UTC round-trip sanity.
    const utcMoved = utcInstantForLocalDate('UTC', '2026-07-07', localTimeOfDayMs('UTC', oldDue));
    expect(utcMoved.toISOString()).toBe('2026-07-07T20:00:00.000Z');
  });
});
