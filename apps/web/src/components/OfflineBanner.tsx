import { WifiOff } from 'lucide-react';

/** Shown when auth degraded to an offline/dev profile (backend unreachable). */
export function OfflineBanner() {
  return (
    <div className="flex h-8 shrink-0 items-center justify-center gap-2 bg-[#3A2E18] text-xs text-warning">
      <WifiOff size={13} />
      Backend unreachable — showing sample data offline. Changes won&apos;t be saved.
    </div>
  );
}
