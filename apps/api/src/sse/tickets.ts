import { randomBytes } from 'node:crypto';
import { SSE_TICKET_TTL_MS } from '@flowtick/shared';

export interface TicketData {
  userId: string;
  workspaceId: string;
  expiresAt: number;
}

/**
 * In-memory single-use SSE tickets (plan.md §11.1): native EventSource cannot
 * send headers, and a raw JWT in a query string would leak into access logs.
 * Tickets are bound to {userId, workspaceId}, expire after 30s, and are
 * deleted on first use.
 */
export class TicketStore {
  private readonly tickets = new Map<string, TicketData>();

  constructor(
    private readonly ttlMs: number = SSE_TICKET_TTL_MS,
    private readonly now: () => number = Date.now,
  ) {}

  issue(userId: string, workspaceId: string): { ticket: string; expiresInMs: number } {
    this.sweep();
    const ticket = randomBytes(24).toString('base64url');
    this.tickets.set(ticket, { userId, workspaceId, expiresAt: this.now() + this.ttlMs });
    return { ticket, expiresInMs: this.ttlMs };
  }

  /** Single use: the ticket is deleted whether or not it is still valid. */
  consume(ticket: string): TicketData | null {
    const data = this.tickets.get(ticket);
    this.tickets.delete(ticket);
    if (!data || data.expiresAt <= this.now()) {
      return null;
    }
    return data;
  }

  get size(): number {
    return this.tickets.size;
  }

  private sweep(): void {
    const now = this.now();
    for (const [key, data] of this.tickets) {
      if (data.expiresAt <= now) this.tickets.delete(key);
    }
  }
}
