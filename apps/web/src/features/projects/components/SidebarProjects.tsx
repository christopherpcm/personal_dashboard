/**
 * Sidebar "Projects" section (plan.md §10.1 zone 2): the real project list
 * (backed by GET /v1/projects) with color dots, plus a create-project dialog
 * (name, key like "WEB", color). Mounted with ONE line in Sidebar.tsx.
 */
import { FolderKanban, Plus } from 'lucide-react';
import { useState } from 'react';
import { NavLink } from 'react-router-dom';

import { ApiError } from '../../../lib/api/client';
import { useCreateProject, useProjectList, useWorkspaceRole } from '../hooks';
import type { Role } from '../permissions';
import { canCreateProject } from '../permissions';
import { Field, Modal, PrimaryButton, GhostButton, inputClass } from './ui';

const PROJECT_COLORS = ['#4772FA', '#66996a', '#26A69A', '#B58A3D', '#7E57C2', '#EF6C99', '#D9534F'];

export function CreateProjectDialog({ onClose }: { onClose: () => void }) {
  const create = useCreateProject();
  const [name, setName] = useState('');
  const [key, setKey] = useState('');
  const [keyTouched, setKeyTouched] = useState(false);
  const [color, setColor] = useState<string>(PROJECT_COLORS[0] as string);
  const [error, setError] = useState<string | null>(null);

  // Auto-suggest a key from the name until the user edits the key directly.
  const derivedKey = keyTouched ? key : name.replace(/[^a-zA-Z0-9]/g, '').slice(0, 4).toUpperCase();
  const keyValid = /^[A-Z][A-Z0-9]{1,9}$/.test(derivedKey);
  const canSubmit = name.trim().length > 0 && keyValid && !create.isPending;

  const submit = () => {
    setError(null);
    create.mutate(
      { name: name.trim(), key: derivedKey, color },
      {
        onSuccess: onClose,
        onError: (err) => {
          setError(err instanceof ApiError ? err.message : 'Could not create project');
        },
      },
    );
  };

  return (
    <Modal
      title="New Project"
      onClose={onClose}
      footer={
        <>
          <GhostButton onClick={onClose}>Cancel</GhostButton>
          <PrimaryButton disabled={!canSubmit} onClick={submit}>
            {create.isPending ? 'Creating…' : 'Create'}
          </PrimaryButton>
        </>
      }
    >
      <Field label="Name">
        <input
          autoFocus
          className={inputClass}
          value={name}
          placeholder="Website redesign"
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && canSubmit) submit();
          }}
        />
      </Field>
      <Field label="Key">
        <input
          className={inputClass}
          value={derivedKey}
          placeholder="WEB"
          maxLength={10}
          onChange={(e) => {
            setKeyTouched(true);
            setKey(e.target.value.toUpperCase());
          }}
        />
        {!keyValid && derivedKey.length > 0 && (
          <span className="mt-1 block text-xs text-danger">
            2–10 chars: a letter, then letters/digits
          </span>
        )}
      </Field>
      <Field label="Color">
        <div className="flex flex-wrap gap-2">
          {PROJECT_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              aria-label={`Color ${c}`}
              onClick={() => setColor(c)}
              className={`h-6 w-6 rounded-full ${color === c ? 'ring-2 ring-accent ring-offset-2 ring-offset-surface' : ''}`}
              style={{ background: c }}
            />
          ))}
        </div>
      </Field>
      {error && <p className="text-xs text-danger">{error}</p>}
    </Modal>
  );
}

export function SidebarProjects() {
  const { data: projects } = useProjectList();
  const role = useWorkspaceRole() as Role | undefined;
  const [dialogOpen, setDialogOpen] = useState(false);
  const mayCreate = canCreateProject(role);

  return (
    <>
      <div className="mt-4 flex h-7 items-center px-2.5 text-xs font-medium text-muted">
        <span className="flex-1">Projects</span>
        {mayCreate && (
          <button
            aria-label="New project"
            title="New project"
            onClick={() => setDialogOpen(true)}
            className="text-faint transition-colors hover:text-text"
          >
            <Plus size={15} />
          </button>
        )}
      </div>

      {(projects ?? []).length === 0 ? (
        <div className="mx-1 rounded bg-surface px-3 py-3 text-xs leading-relaxed text-faint">
          {mayCreate ? (
            <>
              <p>Group team tasks into sprints. Create a project to get started.</p>
              <button
                onClick={() => setDialogOpen(true)}
                className="mt-2 flex items-center gap-1 rounded px-1.5 py-1 text-accent hover:bg-surface-hover"
              >
                <Plus size={14} /> New project
              </button>
            </>
          ) : (
            'Projects you are a member of will appear here.'
          )}
        </div>
      ) : (
        (projects ?? []).map((p) => (
          <NavLink
            key={p.id}
            to={`/project/${p.id}`}
            className={({ isActive }) =>
              `group flex h-9 items-center gap-2.5 rounded px-2.5 text-sm ${
                isActive ? 'bg-selected text-text' : 'text-text hover:bg-surface-hover'
              }`
            }
          >
            <span className="text-muted">
              <FolderKanban size={16} />
            </span>
            <span className="min-w-0 flex-1 truncate">{p.name}</span>
            <span
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ background: p.color ?? 'var(--text-faint)' }}
            />
          </NavLink>
        ))
      )}

      {dialogOpen && <CreateProjectDialog onClose={() => setDialogOpen(false)} />}
    </>
  );
}
