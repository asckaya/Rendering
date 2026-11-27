import type { TaskOptions } from '@rendering/backend/contracts';
import i18n from '../i18n';
export interface TaskDraft {
  text: string;
  options: TaskOptions;
}
export type TaskDrafts = Record<string, TaskDraft>;
export const emptyTaskDraft: TaskDraft = { text: '', options: {} };

export function acknowledgeDraft(
  drafts: TaskDrafts,
  source: string,
  pending: string,
  actual: string,
  sent: string,
): TaskDrafts {
  const original = drafts[source] ?? emptyTaskDraft;
  const inFlight = drafts[pending];
  if (!inFlight) throw new Error(i18n.t('errors.draftMissing'));
  const next = {
    ...drafts,
    [source]: {
      ...original,
      text: original.text.trim() === sent ? '' : original.text,
      options: consumeFeedback(original.options, original.options.feedback),
    },
    [actual]: {
      ...inFlight,
      options: consumeFeedback(inFlight.options, original.options.feedback),
    },
  };
  delete next[pending];
  return next;
}

function consumeFeedback(options: TaskOptions, sent: TaskOptions['feedback']): TaskOptions {
  const { conversation: _conversation, parentRunId: _parent, ...next } = options;
  options = next;
  if (!sent?.length || !options.feedback?.length) return options;
  const remaining = options.feedback.filter(
    (item) => !sent.some((entry) => JSON.stringify(entry) === JSON.stringify(item)),
  );
  if (remaining.length) return { ...options, feedback: remaining };
  const { feedback: _, ...rest } = options;
  return rest;
}

export function rejectDraft(drafts: TaskDrafts, sourceKey: string, pendingKey: string): TaskDrafts {
  const pending = drafts[pendingKey];
  if (!pending) return drafts;
  const source = drafts[sourceKey] ?? emptyTaskDraft;
  const next = {
    ...drafts,
    [sourceKey]: {
      text: [source.text, pending.text].filter((text) => text.trim()).join('\n\n'),
      options: pending.options,
    },
  };
  delete next[pendingKey];
  return next;
}
