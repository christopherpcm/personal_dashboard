/**
 * Data export/import (plan.md §6.9 / §11):
 *   GET  /v1/export?format=json|csv   — caller's personal data
 *   POST /v1/import                   — JSON (lossless round-trip) or CSV
 *
 * CSV basic columns: title,list,status,priority,dueAt,tags,description
 * (tags joined with ';'). JSON is the full ExportData document.
 */
import { Hono } from 'hono';
import {
  exportQueryInput,
  importDataSchema,
  TASK_PRIORITIES,
  TASK_STATUSES,
  type ImportData,
  type ImportTask,
} from '@flowtick/shared';
import { exportImportRepo } from '@flowtick/db';
import { ApiError, parseBody } from '../../errors';
import { parseCsv, stripFormulaGuard, toCsv } from '../../notify/csv';
import type { AppDeps, AppEnv } from '../../types';

const CSV_HEADERS = ['title', 'list', 'status', 'priority', 'dueAt', 'tags', 'description'];

function csvRowsToImportData(rows: string[][]): ImportData {
  const [header, ...body] = rows;
  if (!header) throw new ApiError(400, 'invalid_request', 'CSV is empty');
  const idx = new Map(header.map((h, i) => [h.trim().toLowerCase(), i]));
  if (!idx.has('title')) {
    throw new ApiError(400, 'invalid_request', 'CSV must have a "title" column');
  }
  const cell = (row: string[], name: string): string => {
    const i = idx.get(name);
    // stripFormulaGuard undoes the export-side apostrophe so a title like
    // "=total" round-trips unchanged (audit M-2).
    return i === undefined ? '' : stripFormulaGuard((row[i] ?? '').trim());
  };
  const tasks: ImportTask[] = [];
  for (const row of body) {
    const title = cell(row, 'title');
    if (!title) continue;
    const status = cell(row, 'status');
    const priority = cell(row, 'priority');
    const dueAt = cell(row, 'dueat'); // header keys are lowercased above
    const tags = cell(row, 'tags');
    tasks.push({
      title,
      listName: cell(row, 'list') || undefined,
      status: (TASK_STATUSES as readonly string[]).includes(status)
        ? (status as ImportTask['status'])
        : undefined,
      priority: (TASK_PRIORITIES as readonly string[]).includes(priority)
        ? (priority as ImportTask['priority'])
        : undefined,
      dueAt: dueAt && !Number.isNaN(new Date(dueAt).getTime()) ? new Date(dueAt).toISOString() : undefined,
      tags: tags ? tags.split(';').map((t) => t.trim()).filter(Boolean) : undefined,
      descriptionMd: cell(row, 'description') || undefined,
    });
  }
  const listNames = [...new Set(tasks.map((t) => t.listName).filter((n): n is string => !!n))];
  return { tasks, lists: listNames.map((name) => ({ name })) };
}

export function exportImportRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  // GET /v1/export?format=json|csv
  app.get('/export', async (c) => {
    const parsed = exportQueryInput.safeParse({ format: c.req.query('format') ?? undefined });
    if (!parsed.success) {
      throw new ApiError(400, 'invalid_request', 'format must be json or csv');
    }
    const repo = exportImportRepo(deps.db, c.get('workspaceId'), c.get('user').id);
    const data = await repo.exportData();

    if (parsed.data.format === 'csv') {
      const rows = data.tasks.map((t) => [
        t.title,
        t.listName ?? '',
        t.status ?? 'open',
        t.priority ?? 'none',
        t.dueAt ?? '',
        (t.tags ?? []).join(';'),
        t.descriptionMd ?? '',
      ]);
      c.header('content-type', 'text/csv; charset=utf-8');
      c.header('content-disposition', 'attachment; filename="flowtick-export.csv"');
      return c.body(toCsv(CSV_HEADERS, rows));
    }

    c.header('content-disposition', 'attachment; filename="flowtick-export.json"');
    return c.json(data);
  });

  // POST /v1/import — JSON document or text/csv body
  app.post('/import', async (c) => {
    const contentType = c.req.header('content-type') ?? '';
    let data: ImportData;
    if (contentType.includes('text/csv')) {
      data = csvRowsToImportData(parseCsv(await c.req.text()));
    } else {
      data = await parseBody(c, importDataSchema);
    }
    const repo = exportImportRepo(deps.db, c.get('workspaceId'), c.get('user').id);
    const imported = await repo.importData(data);
    return c.json({ imported }, 201);
  });

  return app;
}
