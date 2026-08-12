/**
 * Chat-assistant configuration singleton (mirrors calendarSync/config.ts /
 * notify/pushService.ts). Dormant unless ANTHROPIC_API_KEY is set — the
 * status route reports `configured: false` and the chat route 404s, exactly
 * like Web Push without VAPID keys or calendar sync without provider creds.
 *
 * `clientFactory` is a test seam (same role as calendarSync's `fetchImpl`):
 * tests inject a fake Anthropic-shaped client instead of hitting the real API.
 */
import Anthropic from '@anthropic-ai/sdk';

/** The minimal surface the chat route needs from the Anthropic SDK client. */
export interface AssistantChatClient {
  messages: {
    stream(params: {
      model: string;
      max_tokens: number;
      system: string;
      messages: { role: 'user' | 'assistant'; content: string }[];
    }): AsyncIterable<{ type: string; delta?: { type: string; text?: string } }>;
  };
}

interface AssistantState {
  apiKey: string | null;
  clientFactory: (apiKey: string) => AssistantChatClient;
}

function defaultClientFactory(apiKey: string): AssistantChatClient {
  return new Anthropic({ apiKey }) as unknown as AssistantChatClient;
}

const state: AssistantState = {
  apiKey: null,
  clientFactory: defaultClientFactory,
};

export interface ConfigureAssistantOpts {
  apiKey?: string | null;
  /** Test seam: replaces the real Anthropic client construction. */
  clientFactory?: (apiKey: string) => AssistantChatClient;
}

/** Configure from env at boot, or from tests. */
export function configureAssistant(opts: ConfigureAssistantOpts): void {
  if ('apiKey' in opts) state.apiKey = opts.apiKey || null;
  if (opts.clientFactory) state.clientFactory = opts.clientFactory;
}

/** Reset to "disabled" + the real Anthropic client factory (test isolation). */
export function resetAssistantConfig(): void {
  state.apiKey = null;
  state.clientFactory = defaultClientFactory;
}

export function isAssistantConfigured(): boolean {
  return state.apiKey !== null;
}

/** Throws if unconfigured — callers must check `isAssistantConfigured()` first. */
export function getAssistantChatClient(): AssistantChatClient {
  if (!state.apiKey) {
    throw new Error('Assistant is not configured — check isAssistantConfigured() first');
  }
  return state.clientFactory(state.apiKey);
}
