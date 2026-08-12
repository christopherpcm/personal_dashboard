/**
 * Rail entry point + popover for the read-only chat assistant (design doc
 * 2026-08-12-chat-assistant-design.md). Structurally mirrors
 * NotificationsBell: a rail icon button that opens a focus-trapped desktop
 * popover or a phone bottom Sheet, sharing one `content` fragment. Confirmed
 * scope (2026-08-12): current open project + the caller's own assigned work
 * — `projectId` here is read from the URL the same way IconRail highlights
 * the Projects rail icon, since there is no shared "current project" hook.
 *
 * Read-only: this panel has no create/edit/delete affordance anywhere. It
 * only ever sends the transcript + optional projectId to the server.
 */
import { useEffect, useRef, useState } from 'react';
import { MessageCircle, Send } from 'lucide-react';
import { useLocation } from 'react-router';

import { Sheet } from '../../components/ui/Sheet';
import { useFocusTrap } from '../../lib/a11y/focusTrap';
import { useBreakpoint } from '../../lib/useBreakpoint';
import { streamAssistantChat } from './api';
import { useAssistantStatus } from './hooks';
import type { ChatMessage } from './types';

function currentProjectId(pathname: string): string | null {
  return pathname.match(/^\/project\/([^/]+)/)?.[1] ?? null;
}

export function AssistantPanel() {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const { isPhone } = useBreakpoint();
  const { pathname } = useLocation();
  const projectId = currentProjectId(pathname);

  const { data: status } = useAssistantStatus(open);
  const configured = status?.configured ?? false;

  // On phone the Sheet primitive owns the focus trap (Esc / scrim close).
  useFocusTrap(panelRef, open && !isPhone, () => setOpen(false));

  useEffect(() => () => abortRef.current?.abort(), []);

  async function send() {
    const text = input.trim();
    if (!text || busy) return;
    setInput('');
    setError(null);
    const history: ChatMessage[] = [...messages, { role: 'user', content: text }];
    setMessages([...history, { role: 'assistant', content: '' }]);
    setBusy(true);

    const controller = new AbortController();
    abortRef.current = controller;
    try {
      await streamAssistantChat(history, {
        projectId,
        signal: controller.signal,
        onDelta: (chunk) => {
          setMessages((prev) => {
            const next = [...prev];
            const last = next[next.length - 1];
            if (last?.role === 'assistant') {
              next[next.length - 1] = { ...last, content: last.content + chunk };
            }
            return next;
          });
        },
      });
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setError(err instanceof Error ? err.message : 'Something went wrong.');
      }
    } finally {
      setBusy(false);
    }
  }

  // Panel body — shared verbatim by the desktop popover and the phone sheet.
  const content = (
    <>
      <div className="flex h-11 shrink-0 items-center border-b border-border px-4">
        <span className="text-sm font-medium text-text">Assistant</span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {!configured && (
          <p className="text-sm text-faint">
            Chat assistant not configured on the server (set ANTHROPIC_API_KEY).
          </p>
        )}
        {configured && messages.length === 0 && (
          <p className="text-sm text-faint">
            Ask about your tasks{projectId ? ' or this project' : ''}. Read-only — it can&apos;t
            make changes.
          </p>
        )}
        {configured && messages.length > 0 && (
          <ul className="space-y-3">
            {messages.map((m, i) => (
              <li key={i} className={m.role === 'user' ? 'text-right' : 'text-left'}>
                <span
                  className={`inline-block max-w-[85%] whitespace-pre-wrap rounded-lg px-3 py-2 text-left text-sm ${
                    m.role === 'user' ? 'bg-accent text-white' : 'bg-surface-hover text-text'
                  }`}
                >
                  {m.content || (busy && i === messages.length - 1 ? '…' : '')}
                </span>
              </li>
            ))}
          </ul>
        )}
        {error && <p className="mt-2 text-xs text-overdue">{error}</p>}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
        className="flex shrink-0 items-center gap-2 border-t border-border p-3"
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={!configured || busy}
          placeholder={configured ? 'Ask a question…' : 'Not configured'}
          aria-label="Message"
          className="min-w-0 flex-1 rounded-md border border-border bg-surface px-3 py-1.5 text-sm text-text disabled:opacity-50"
        />
        <button
          type="submit"
          aria-label="Send"
          disabled={!configured || busy || !input.trim()}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-accent text-white disabled:opacity-50"
        >
          <Send size={14} />
        </button>
      </form>
    </>
  );

  return (
    <div className="relative">
      <button
        title="Assistant"
        aria-label="Chat assistant"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex h-9 w-9 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-hover hover:text-text"
      >
        <MessageCircle size={19} strokeWidth={2} />
      </button>

      {open &&
        (isPhone ? (
          <Sheet open onClose={() => setOpen(false)} label="Assistant">
            <div className="flex max-h-[80dvh] flex-col">{content}</div>
          </Sheet>
        ) : (
          <div
            ref={panelRef}
            role="dialog"
            aria-label="Assistant"
            className="fixed bottom-3 left-16 z-50 flex max-h-[70vh] w-[360px] flex-col rounded-lg border border-border bg-surface shadow-[var(--shadow)]"
          >
            {content}
          </div>
        ))}
    </div>
  );
}
