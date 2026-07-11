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
        start: b.start,
        end: b.end ?? undefined,
        display: 'background',
        classNames: ['ft-busy'],
        title: b.subject ?? 'Busy',
        extendedProps: { busy: true },
      })),
    [data],
  );

  return { events, show, setShow, count: data?.busy.length ?? 0 };
}
