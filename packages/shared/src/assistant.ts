/**
 * Chat-assistant request schema (design doc 2026-08-12-chat-assistant-design.md).
 * Read-only feature: this validates a chat turn ONLY, never a mutation.
 */
import { z } from 'zod';

export const assistantChatMessage = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().min(1).max(4000),
});

export const assistantChatInput = z.object({
  messages: z.array(assistantChatMessage).min(1).max(50),
  /** The project the caller currently has open in the UI, if any. */
  projectId: z.uuid().optional(),
});

export type AssistantChatMessage = z.infer<typeof assistantChatMessage>;
export type AssistantChatInput = z.infer<typeof assistantChatInput>;
