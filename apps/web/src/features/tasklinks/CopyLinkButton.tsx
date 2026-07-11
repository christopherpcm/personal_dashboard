import { Check, Link2 } from 'lucide-react';
import { useState } from 'react';

import { taskDeepLink } from './taskUrl';

/** Copies a task's deep link to the clipboard with brief "copied" feedback. */
export function CopyLinkButton({
  taskId,
  className,
  size = 16,
}: {
  taskId: string;
  className?: string;
  size?: number;
}) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    const url = taskDeepLink(taskId);
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      // Clipboard API unavailable (insecure context) — legacy fallback.
      const ta = document.createElement('textarea');
      ta.value = url;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
      } catch {
        /* give up silently */
      }
      ta.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <button
      onClick={copy}
      aria-label="Copy task link"
      title={copied ? 'Link copied' : 'Copy link'}
      className={className ?? 'hover:text-text'}
    >
      {copied ? <Check size={size} className="text-success" /> : <Link2 size={size} />}
    </button>
  );
}
