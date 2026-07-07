/**
 * Settings-page data plumbing (plan.md §6.9): export download (JSON/CSV),
 * import upload (JSON/CSV). CSV needs raw text, so these helpers do their own
 * fetch with the same auth/workspace headers the shared client injects.
 */
import { getActiveWorkspaceId } from '../../store/workspaceStore';

function headersFor(token: string | null): Record<string, string> {
  const headers: Record<string, string> = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const ws = getActiveWorkspaceId();
  if (ws) headers['X-Workspace-Id'] = ws;
  return headers;
}

function saveBlob(content: string, mime: string, filename: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function downloadExport(format: 'json' | 'csv', token: string | null): Promise<void> {
  const res = await fetch(`/v1/export?format=${format}`, { headers: headersFor(token) });
  if (!res.ok) throw new Error(`Export failed (HTTP ${res.status})`);
  const text = await res.text();
  const stamp = new Date().toISOString().slice(0, 10);
  if (format === 'csv') {
    saveBlob(text, 'text/csv;charset=utf-8', `flowtick-export-${stamp}.csv`);
  } else {
    saveBlob(text, 'application/json', `flowtick-export-${stamp}.json`);
  }
}

export interface ImportSummary {
  lists: number;
  tags: number;
  tasks: number;
  habits: number;
}

export async function uploadImport(file: File, token: string | null): Promise<ImportSummary> {
  const text = await file.text();
  const isCsv = file.name.toLowerCase().endsWith('.csv');
  const res = await fetch('/v1/import', {
    method: 'POST',
    headers: {
      ...headersFor(token),
      'content-type': isCsv ? 'text/csv' : 'application/json',
    },
    body: text,
  });
  if (!res.ok) {
    let message = `Import failed (HTTP ${res.status})`;
    try {
      const payload = (await res.json()) as { error?: { message?: string } };
      if (payload.error?.message) message = payload.error.message;
    } catch {
      /* keep default */
    }
    throw new Error(message);
  }
  const body = (await res.json()) as { imported: ImportSummary };
  return body.imported;
}
