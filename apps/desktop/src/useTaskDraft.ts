import { useState } from 'react';
import { acknowledgeDraft, emptyTaskDraft, rejectDraft, type TaskDrafts } from './lib/task-drafts';
import type { TaskOptions } from './types';

export function useTaskDraft(context: string, inheritedOptions: TaskOptions = {}) {
  const [drafts, setDrafts] = useState<TaskDrafts>({});
  const fallback = { ...emptyTaskDraft, options: inheritedOptions };
  const current = drafts[context] ?? fallback;
  function update(patch: Partial<typeof emptyTaskDraft>) {
    setDrafts((previous) => ({
      ...previous,
      [context]: { ...(previous[context] ?? fallback), ...patch },
    }));
  }
  return {
    ...current,
    setText: (text: string) => update({ text }),
    setOptions: (options: TaskOptions) => update({ options }),
    newTask: (project: string) =>
      setDrafts((previous) => ({
        ...previous,
        [`new:${project}`]: { text: '', options: { conversation: 'new' } },
      })),
    pending: (clientId: string, project: string) =>
      setDrafts((previous) => ({
        ...previous,
        [`${clientId}:${project}`]: {
          text: '',
          options: (previous[context] ?? fallback).options,
        },
      })),
    accepted: (id: string, clientId: string, project: string, sent: string) =>
      setDrafts((previous) =>
        acknowledgeDraft(previous, context, `${clientId}:${project}`, `${id}:${project}`, sent),
      ),
    rejected: (clientId: string, project: string) =>
      setDrafts((previous) => rejectDraft(previous, context, `${clientId}:${project}`)),
  };
}
