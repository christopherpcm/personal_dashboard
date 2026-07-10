/**
 * Rail "Sync now" button (fix #5). Manual full refresh — invalidates every
 * TanStack Query so all live data refetches. Spins while the refetch settles
 * (with a short floor so the spin is always visible).
 */
import { useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { useState } from 'react';

const railBtn =
  'flex h-9 w-9 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-hover hover:text-text disabled:cursor-default';

export function SyncRailButton() {
  const qc = useQueryClient();
  const [spinning, setSpinning] = useState(false);

  const sync = async () => {
    if (spinning) return;
    setSpinning(true);
    try {
      await Promise.all([
        qc.invalidateQueries(),
        new Promise((resolve) => setTimeout(resolve, 500)), // keep the spin visible
      ]);
    } finally {
      setSpinning(false);
    }
  };

  return (
    <button
      title="Sync now"
      aria-label="Sync now"
      disabled={spinning}
      onClick={() => void sync()}
      className={railBtn}
    >
      <RefreshCw size={19} strokeWidth={2} className={spinning ? 'animate-spin' : undefined} />
    </button>
  );
}
