import { apiFetch } from '../../lib/api/client';
import type { Priority } from '../../data/types';

/** Reusable task body stored in a template (mirrors shared templatePayloadSchema). */
export interface TemplatePayload {
  title: string;
  descriptionMd?: string;
  priority?: Priority;
  /** Tag NAMES — instantiation resolves/creates owner tags by name. */
  tagNames?: string[];
  subtasks?: { title: string }[];
  checklist?: { text: string }[];
  durationMinutes?: number | null;
}

export interface TaskTemplate {
  id: string;
  name: string;
  payload: TemplatePayload;
}

interface WireTemplate {
  id: string;
  name: string;
  payload: TemplatePayload;
}

export async function listTemplates(): Promise<TaskTemplate[]> {
  const res = await apiFetch<{ templates: WireTemplate[] }>('/v1/task-templates');
  return res.templates;
}

export async function createTemplate(input: {
  name: string;
  payload: TemplatePayload;
}): Promise<TaskTemplate> {
  const res = await apiFetch<{ template: WireTemplate }>('/v1/task-templates', {
    method: 'POST',
    body: input,
  });
  return res.template;
}

export async function updateTemplate(
  id: string,
  patch: { name?: string; payload?: TemplatePayload },
): Promise<TaskTemplate> {
  const res = await apiFetch<{ template: WireTemplate }>(`/v1/task-templates/${id}`, {
    method: 'PATCH',
    body: patch,
  });
  return res.template;
}

export async function deleteTemplate(id: string): Promise<void> {
  await apiFetch(`/v1/task-templates/${id}`, { method: 'DELETE' });
}
