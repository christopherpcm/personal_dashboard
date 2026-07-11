/**
 * Wand button that opens the auto-schedule preview dialog. Renders NOTHING when
 * the feature is disabled (server flag off) — the hard requirement that nothing
 * about auto-scheduling appears in the UI until it's turned on. Mounted in the
 * calendar toolbar, so it shows in both the Calendar page and the personal
 * calendar view mode.
 */
import { Wand2 } from 'lucide-react';
import { useState } from 'react';

import { AutoScheduleDialog } from './AutoScheduleDialog';
import { useAutoScheduleEnabled } from './hooks';

export function AutoScheduleButton() {
  const enabled = useAutoScheduleEnabled();
  const [open, setOpen] = useState(false);

  if (!enabled) return null;

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        title="Auto-schedule unscheduled tasks"
        aria-label="Auto-schedule"
        className="flex items-center gap-1.5 rounded border border-border px-2.5 py-1 text-sm text-text hover:bg-surface-hover"
      >
        <Wand2 size={14} className="text-accent" />
        Auto-schedule
      </button>
      {open && <AutoScheduleDialog onClose={() => setOpen(false)} />}
    </>
  );
}
