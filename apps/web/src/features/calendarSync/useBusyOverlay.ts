/**
 * Busy-time overlay for the calendar (Wave 3). Fetches the caller's merged
 * busy blocks for the visible range and shapes them as muted, non-interactive
 * FullCalendar background events. When no external calendar is connected the
 * endpoint returns an empty list, so the overlay is simply absent.
 */
import type { EventInput } from '@fullcalendar/core';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';

import { getBusy } from './api';

/** Truncate a timestamp's fractional seconds to 3 digits (standard ISO 8601 ms). */
function toMillisecondIso(iso: string): string {
  return iso.replace(/\.(\d{3})\d*Z$/, '.$1Z');
}

export interface BusyOverlay {
  events: EventInput[];
  show: boolean;
  setShow: (show: boolean) => void;
  count: number;
}

export function useBusyOverlay(range: { from: string; to: string } | null): BusyOverlay {
  const [show, setShow] = useState(true);

  const { data } = useQuery({
    queryKey: ['calendar-busy', range?.from, range?.to],
    queryFn: () => getBusy(range!.from, range!.to),
    enabled: range !== null,
    // Busy blocks change rarely; avoid hammering on every range nudge.
    staleTime: 60_000,
  });

  const events = useMemo<EventInput[]>(
    () =>
      (data?.busy ?? []).map((b, i) => ({
        id: `busy-${i}-${b.start}`,
        // Providers (e.g. Microsoft Graph) return 7-fractional-digit
        // timestamps (.NET precision, e.g. "...14:15:00.0000000Z") that
        // FullCalendar's own ISO parser doesn't recognize as a valid instant
        // and silently drops. Truncate to standard 3-digit milliseconds.
        start: toMillisecondIso(b.start),
        end: b.end ? toMillisecondIso(b.end) : undefined,
        display: 'background',
        classNames: ['ft-busy'],
        title: b.subject ?? 'Busy',
        extendedProps: { busy: true },
      })),
    [data],
  );

  return { events, show, setShow, count: data?.busy.length ?? 0 };
}
