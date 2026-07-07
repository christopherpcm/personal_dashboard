/**
 * Sprint management dialogs (plan.md §7.3):
 *  - CreateSprintDialog: name / goal / start & end dates.
 *  - CompleteSprintDialog: choose where unfinished tasks go
 *    (backlog, or another non-completed sprint — POST .../complete {moveTo}).
 *
 * The "one active sprint per project" rule is enforced by the backend; its 409
 * error is surfaced inline by the caller (ProjectHeader) when Start fails.
 */
import { useState } from 'react';

import { ApiError } from '../../../lib/api/client';
import { useCompleteSprint, useCreateSprint } from '../hooks';
import type { ApiSprint } from '../types';
import { Field, GhostButton, Modal, PrimaryButton, inputClass } from './ui';

export function CreateSprintDialog({
  projectId,
  onClose,
}: {
  projectId: string;
  onClose: () => void;
}) {
  const create = useCreateSprint(projectId);
  const [name, setName] = useState('');
  const [goal, setGoal] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [error, setError] = useState<string | null>(null);

  const datesOk = !startDate || !endDate || startDate <= endDate;
  const canSubmit = name.trim().length > 0 && datesOk && !create.isPending;

  const submit = () => {
    setError(null);
    create.mutate(
      {
        name: name.trim(),
        goal: goal.trim() || undefined,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
      },
      {
        onSuccess: onClose,
        onError: (err) =>
          setError(err instanceof ApiError ? err.message : 'Could not create sprint'),
      },
    );
  };

  return (
    <Modal
      title="New Sprint"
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
          placeholder="Sprint 1"
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <Field label="Goal">
        <textarea
          className={`${inputClass} min-h-16 resize-y`}
          value={goal}
          placeholder="What this sprint aims to deliver"
          onChange={(e) => setGoal(e.target.value)}
        />
      </Field>
      <div className="flex gap-3">
        <div className="flex-1">
          <Field label="Start date">
            <input
              type="date"
              className={inputClass}
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
            />
          </Field>
        </div>
        <div className="flex-1">
          <Field label="End date">
            <input
              type="date"
              className={inputClass}
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
            />
          </Field>
        </div>
      </div>
      {!datesOk && <p className="text-xs text-danger">End date must be on or after start date.</p>}
      {error && <p className="text-xs text-danger">{error}</p>}
    </Modal>
  );
}

export function CompleteSprintDialog({
  projectId,
  sprint,
  sprints,
  onClose,
}: {
  projectId: string;
  sprint: ApiSprint;
  sprints: ApiSprint[];
  onClose: () => void;
}) {
  const complete = useCompleteSprint(projectId);
  const [moveTo, setMoveTo] = useState<string>('backlog');
  const [error, setError] = useState<string | null>(null);

  // Valid destinations for carried-over tasks: backlog, or any OTHER
  // non-completed sprint of this project (backend rejects completed targets).
  const targets = sprints.filter((s) => s.id !== sprint.id && s.status !== 'completed');

  const submit = () => {
    setError(null);
    complete.mutate(
      { sprintId: sprint.id, moveTo },
      {
        onSuccess: onClose,
        onError: (err) =>
          setError(err instanceof ApiError ? err.message : 'Could not complete sprint'),
      },
    );
  };

  return (
    <Modal
      title={`Complete "${sprint.name}"`}
      onClose={onClose}
      footer={
        <>
          <GhostButton onClick={onClose}>Cancel</GhostButton>
          <PrimaryButton disabled={complete.isPending} onClick={submit}>
            {complete.isPending ? 'Completing…' : 'Complete sprint'}
          </PrimaryButton>
        </>
      }
    >
      <p className="mb-3 text-sm text-muted">
        Unfinished tasks (anything not Done or Won&apos;t Do) will be moved out of this sprint.
        Choose where they go:
      </p>
      <Field label="Move unfinished tasks to">
        <select className={inputClass} value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
          <option value="backlog">Backlog</option>
          {targets.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} {s.status === 'active' ? '(active)' : '(planned)'}
            </option>
          ))}
        </select>
      </Field>
      {error && <p className="text-xs text-danger">{error}</p>}
    </Modal>
  );
}
