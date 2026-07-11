import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useDataSource } from '../../data/DataSourceContext';
import { useTags } from '../../data/hooks';
import {
  createTemplate,
  deleteTemplate,
  listTemplates,
  updateTemplate,
  type TaskTemplate,
  type TemplatePayload,
} from './templatesApi';

const TEMPLATES_KEY = ['task-templates'];

export function useTemplates() {
  return useQuery({ queryKey: TEMPLATES_KEY, queryFn: listTemplates });
}

export function useCreateTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: createTemplate,
    onSuccess: () => void qc.invalidateQueries({ queryKey: TEMPLATES_KEY }),
  });
}

export function useUpdateTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: { name?: string; payload?: TemplatePayload } }) =>
      updateTemplate(id, patch),
    onSuccess: () => void qc.invalidateQueries({ queryKey: TEMPLATES_KEY }),
  });
}

export function useDeleteTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteTemplate(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: TEMPLATES_KEY }),
  });
}

/**
 * Instantiate a template into a target list: creates the task, then its
 * subtasks/checklist, resolving tag NAMES to owner tag ids (creating any that
 * don't exist yet — the server dedupes case-insensitively).
 */
export function useInstantiateTemplate() {
  const ds = useDataSource();
  const qc = useQueryClient();
  const { data: tags } = useTags();
  return useMutation({
    mutationFn: async ({ template, listId }: { template: TaskTemplate; listId: string }) => {
      const p = template.payload;
      const tagIds: string[] = [];
      for (const name of p.tagNames ?? []) {
        const existing = (tags ?? []).find((t) => t.name.toLowerCase() === name.toLowerCase());
        tagIds.push(existing ? existing.id : (await ds.createTag({ name })).id);
      }
      const task = await ds.createTask({
        title: p.title,
        listId,
        priority: p.priority,
        descriptionMd: p.descriptionMd,
        durationMinutes: p.durationMinutes ?? undefined,
        tagIds: tagIds.length > 0 ? tagIds : undefined,
      });
      for (const s of p.subtasks ?? []) await ds.createSubtask(task.id, s.title);
      for (const c of p.checklist ?? []) await ds.createChecklistItem(task.id, c.text);
      return task;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['tasks'] });
      void qc.invalidateQueries({ queryKey: ['sidebarCounts'] });
      void qc.invalidateQueries({ queryKey: ['tags'] });
    },
  });
}
