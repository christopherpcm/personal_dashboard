/**
 * Custom smart-list ("filter") rules (plan.md §6.2): AND/OR logic over
 * list / tag / date / priority / keyword. Stored as jsonb on `filters.rules`;
 * translated to SQL by packages/db (`filterRulesCondition`).
 */
import { z } from 'zod';
import { taskPrioritySchema } from '../schemas';

export const FILTER_DATE_PRESETS = [
  'today',
  'tomorrow',
  'next7',
  'overdue',
  'nodate',
] as const;
export type FilterDatePreset = (typeof FILTER_DATE_PRESETS)[number];

export const filterConditionSchema = z.discriminatedUnion('field', [
  z.object({ field: z.literal('list'), listIds: z.array(z.uuid()).min(1).max(50) }),
  z.object({ field: z.literal('tag'), tagIds: z.array(z.uuid()).min(1).max(50) }),
  z.object({
    field: z.literal('priority'),
    priorities: z.array(taskPrioritySchema).min(1).max(4),
  }),
  z.object({ field: z.literal('date'), preset: z.enum(FILTER_DATE_PRESETS) }),
  z.object({ field: z.literal('keyword'), keyword: z.string().trim().min(1).max(200) }),
]);
export type FilterCondition = z.infer<typeof filterConditionSchema>;

export const filterRulesSchema = z.object({
  combinator: z.enum(['and', 'or']).default('and'),
  conditions: z.array(filterConditionSchema).max(20).default([]),
});
export type FilterRules = z.infer<typeof filterRulesSchema>;

export const EMPTY_FILTER_RULES: FilterRules = { combinator: 'and', conditions: [] };
