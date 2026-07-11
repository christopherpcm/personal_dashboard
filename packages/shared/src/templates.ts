/**
 * Wave 3: task templates (Todoist/Notion-style reusable task structures).
 * Owner-scoped personal entities, workspace-bound (plan.md §4/§5). The template
 * body snapshots a task's structure; instantiation re-creates it in a chosen
 * list via the existing task/subtask/checklist/tag endpoints.
 */
import { z } from 'zod';
import { taskPrioritySchema } from './schemas';

/** The reusable body stored in task_templates.payload (jsonb). */
export const templatePayloadSchema = z.object({
  title: z.string().trim().min(1).max(500),
  descriptionMd: z.string().max(20_000).optional(),
  priority: taskPrioritySchema.optional(),
  /** Tag NAMES (not ids) — instantiation resolves/creates owner tags by name. */
  tagNames: z.array(z.string().trim().min(1).max(60)).max(50).optional(),
  subtasks: z.array(z.object({ title: z.string().trim().min(1).max(500) })).max(200).optional(),
  checklist: z.array(z.object({ text: z.string().trim().min(1).max(500) })).max(200).optional(),
  durationMinutes: z.number().int().min(0).max(100_000).nullable().optional(),
});
export type TemplatePayload = z.infer<typeof templatePayloadSchema>;

export const createTaskTemplateInput = z.object({
  name: z.string().trim().min(1).max(120),
  payload: templatePayloadSchema,
});
export type CreateTaskTemplateInput = z.infer<typeof createTaskTemplateInput>;

export const updateTaskTemplateInput = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    payload: templatePayloadSchema.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Empty patch' });
export type UpdateTaskTemplateInput = z.infer<typeof updateTaskTemplateInput>;
