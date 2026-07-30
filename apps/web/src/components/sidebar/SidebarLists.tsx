import {
  ChevronDown,
  ChevronRight,
  Folder as FolderIcon,
  FolderPlus,
  List as ListIcon,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';

import {
  useCreateFolder,
  useCreateList,
  useDeleteFolder,
  useDeleteList,
  useFolders,
  useLists,
  useSidebarCounts,
  useUpdateFolder,
  useUpdateList,
} from '../../data/hooks';
import type { Folder, List } from '../../data/types';
import {
  ColorSwatches,
  fieldClass,
  Modal,
  ModalActions,
  RowActionButton,
  SectionHeader,
  SidebarRow,
} from './parts';

interface ListDraft {
  id?: string;
  name: string;
  color: string;
  emoji: string;
  folderId: string;
}

const emptyDraft = (): ListDraft => ({ name: '', color: '#4772FA', emoji: '', folderId: '' });

function ListDialog({
  draft,
  folders,
  onChange,
  onClose,
  onSubmit,
}: {
  draft: ListDraft;
  folders: Folder[];
  onChange: (d: ListDraft) => void;
  onClose: () => void;
  onSubmit: () => void;
}) {
  return (
    <Modal title={draft.id ? 'Edit List' : 'Add List'} onClose={onClose}>
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-2">
          <input
            value={draft.emoji}
            onChange={(e) => onChange({ ...draft, emoji: e.target.value.slice(0, 4) })}
            placeholder="🙂"
            aria-label="List emoji"
            className="h-8 w-12 rounded border border-border bg-canvas px-2 text-center text-sm text-text placeholder:text-faint focus:border-accent focus:outline-none"
          />
          <input
            value={draft.name}
            onChange={(e) => onChange({ ...draft, name: e.target.value })}
            placeholder="List name"
            aria-label="List name"
            autoFocus
            onKeyDown={(e) => {
              if (e.key === 'Enter' && draft.name.trim()) onSubmit();
            }}
            className={fieldClass}
          />
        </div>
        <ColorSwatches value={draft.color} onChange={(color) => onChange({ ...draft, color })} />
        {folders.length > 0 && (
          <select
            value={draft.folderId}
            onChange={(e) => onChange({ ...draft, folderId: e.target.value })}
            aria-label="Folder"
            className={fieldClass}
          >
            <option value="">No folder</option>
            {folders.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        )}
      </div>
      <ModalActions
        onCancel={onClose}
        onSubmit={onSubmit}
        submitLabel={draft.id ? 'Save' : 'Add'}
        submitDisabled={!draft.name.trim()}
      />
    </Modal>
  );
}

/** Sidebar "Lists" section: folders (expand/collapse) + owner lists with CRUD. */
export function SidebarLists() {
  const { data: lists } = useLists();
  const { data: folders } = useFolders();
  const { data: counts } = useSidebarCounts();
  const createList = useCreateList();
  const updateList = useUpdateList();
  const deleteList = useDeleteList();
  const createFolder = useCreateFolder();
  const updateFolder = useUpdateFolder();
  const deleteFolder = useDeleteFolder();
  const navigate = useNavigate();

  const [dialog, setDialog] = useState<ListDraft | null>(null);
  const [folderPrompt, setFolderPrompt] = useState<{ id?: string; name: string } | null>(null);
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({});

  const userLists = useMemo(() => (lists ?? []).filter((l) => !l.isInbox), [lists]);
  const allFolders = folders ?? [];
  const looseLists = userLists.filter(
    (l) => !l.folderId || !allFolders.some((f) => f.id === l.folderId),
  );

  const submitDialog = () => {
    if (!dialog || !dialog.name.trim()) return;
    const payload = {
      name: dialog.name.trim(),
      color: dialog.color,
      emoji: dialog.emoji.trim() || undefined,
      folderId: dialog.folderId || undefined,
    };
    if (dialog.id) {
      updateList.mutate({
        id: dialog.id,
        patch: {
          name: payload.name,
          color: payload.color,
          emoji: payload.emoji ?? null,
          folderId: payload.folderId ?? null,
        },
      });
    } else {
      createList.mutate(payload);
    }
    setDialog(null);
  };

  const submitFolderPrompt = () => {
    if (!folderPrompt || !folderPrompt.name.trim()) return;
    if (folderPrompt.id) {
      updateFolder.mutate({ id: folderPrompt.id, name: folderPrompt.name.trim() });
    } else {
      createFolder.mutate(folderPrompt.name.trim());
    }
    setFolderPrompt(null);
  };

  const removeList = (list: List) => {
    if (window.confirm(`Delete "${list.name}"? Its tasks move to the Trash.`)) {
      deleteList.mutate(list.id, { onSuccess: () => navigate('/inbox') });
    }
  };

  const listRow = (l: List, indent = false) => (
    <div key={l.id} className={indent ? 'ml-4' : undefined}>
      <SidebarRow
        to={`/list/${l.id}`}
        icon={l.emoji ? <span className="text-[15px] leading-none">{l.emoji}</span> : <ListIcon size={17} />}
        label={l.name}
        colorDot={l.color}
        count={counts?.perList[l.id] ?? 0}
        actions={
          <>
            <RowActionButton
              label={`Edit ${l.name}`}
              onClick={() =>
                setDialog({
                  id: l.id,
                  name: l.name,
                  color: l.color,
                  emoji: l.emoji ?? '',
                  folderId: l.folderId ?? '',
                })
              }
            >
              <Pencil size={13} />
            </RowActionButton>
            <RowActionButton label={`Delete ${l.name}`} danger onClick={() => removeList(l)}>
              <Trash2 size={13} />
            </RowActionButton>
          </>
        }
      />
    </div>
  );

  return (
    <>
      <div>
        <SectionHeader
          label="Lists"
          onAdd={() => setDialog(emptyDraft())}
          addLabel="Add list"
          extraActions={
            <button
              aria-label="Add folder"
              title="Add folder"
              onClick={() => setFolderPrompt({ name: '' })}
              className="text-muted hover:text-text"
            >
              <FolderPlus size={14} />
            </button>
          }
        />

        {allFolders.map((f) => {
          const contained = userLists.filter((l) => l.folderId === f.id);
          const collapsed = !!collapsedFolders[f.id];
          return (
            <div key={f.id}>
              <button
                onClick={() =>
                  setCollapsedFolders((prev) => ({ ...prev, [f.id]: !prev[f.id] }))
                }
                aria-expanded={!collapsed}
                className="group flex h-9 w-full items-center gap-2.5 rounded px-2.5 text-sm text-text hover:bg-surface-hover"
              >
                <span className="text-muted">
                  {collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                </span>
                <FolderIcon size={15} className="text-muted" />
                <span className="min-w-0 flex-1 truncate text-left">{f.name}</span>
                <span className="flex items-center gap-1 [@media(hover:hover)]:hidden [@media(hover:hover)]:group-hover:flex">
                  {/*
                    The missing obvious action. A folder's only hover actions
                    were Rename and Delete, so there was no way to put a list
                    INTO it from the folder itself — you had to open Add List and
                    find the folder in a dropdown. This pre-selects the folder.
                  */}
                  <RowActionButton
                    label={`Add a list to ${f.name}`}
                    onClick={() => setDialog({ ...emptyDraft(), folderId: f.id })}
                  >
                    <Plus size={13} />
                  </RowActionButton>
                  <RowActionButton
                    label={`Rename ${f.name}`}
                    onClick={() => setFolderPrompt({ id: f.id, name: f.name })}
                  >
                    <Pencil size={13} />
                  </RowActionButton>
                  <RowActionButton
                    label={`Delete ${f.name}`}
                    danger
                    onClick={() => {
                      if (window.confirm(`Delete folder "${f.name}"? Lists move to the top level.`)) {
                        deleteFolder.mutate(f.id);
                      }
                    }}
                  >
                    <Trash2 size={13} />
                  </RowActionButton>
                </span>
              </button>
              {!collapsed && contained.length === 0 && (
                /* An empty folder used to render as a bare chevron + name with
                   nothing under it, which reads as broken rather than empty. */
                <button
                  onClick={() => setDialog({ ...emptyDraft(), folderId: f.id })}
                  className="ml-4 flex h-8 w-full items-center gap-2 rounded px-2.5 text-left text-xs text-faint hover:bg-surface-hover hover:text-muted"
                >
                  <Plus size={13} />
                  No lists yet — add one
                </button>
              )}
              {!collapsed && contained.map((l) => listRow(l, true))}
            </div>
          );
        })}

        {looseLists.map((l) => listRow(l))}
      </div>

      {dialog && (
        <ListDialog
          draft={dialog}
          folders={allFolders}
          onChange={setDialog}
          onClose={() => setDialog(null)}
          onSubmit={submitDialog}
        />
      )}

      {folderPrompt && (
        <Modal
          title={folderPrompt.id ? 'Rename Folder' : 'Add Folder'}
          onClose={() => setFolderPrompt(null)}
        >
          <input
            value={folderPrompt.name}
            onChange={(e) => setFolderPrompt({ ...folderPrompt, name: e.target.value })}
            placeholder="Folder name"
            aria-label="Folder name"
            autoFocus
            onKeyDown={(e) => {
              if (e.key === 'Enter' && folderPrompt.name.trim()) submitFolderPrompt();
            }}
            className={fieldClass}
          />
          <ModalActions
            onCancel={() => setFolderPrompt(null)}
            onSubmit={submitFolderPrompt}
            submitLabel={folderPrompt.id ? 'Save' : 'Add'}
            submitDisabled={!folderPrompt.name.trim()}
          />
        </Modal>
      )}
    </>
  );
}
