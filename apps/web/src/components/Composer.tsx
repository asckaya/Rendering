import { TextArea } from '@heroui/react';
import type { ElementFeedback, TaskType } from '@rendering/backend/contracts';
import {
  ArrowUp,
  ChevronDown,
  FileText,
  Folder,
  LoaderCircle,
  MessageSquare,
  Square,
  Workflow,
  X,
} from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '../lib/utils';
import type { ComposerActivity } from '../types';
import { AttachmentPicker } from './AttachmentPicker';
import { IconButton } from './ui';
import { Select } from './ui/Select';

const TASK_TYPE_OPTIONS: readonly TaskType[] = [
  'auto',
  'page',
  'review',
  'requirements',
  'competitive',
  'document',
];

interface Props {
  attachmentIds?: readonly string[];
  onAttachmentsChange?: (ids: string[]) => void;
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  activity: ComposerActivity;
  onStop: () => void;
  project: string;
  projects: { slug: string; name: string }[];
  onProject: (project: string) => void;
  onNewProject: () => void;
  onWorkflow: () => void;
  taskType?: TaskType;
  onTaskType?: (value: TaskType) => void;
  home: boolean;
  workflowLabel?: string;
  children?: ReactNode;
  feedback?: readonly ElementFeedback[];
  onRemoveFeedback?: (index: number) => void;
}

export function Composer({
  attachmentIds = [],
  onAttachmentsChange,
  value,
  onChange,
  onSend,
  activity,
  onStop,
  project,
  projects,
  onProject,
  onNewProject,
  onWorkflow,
  taskType = 'auto',
  onTaskType,
  home,
  workflowLabel,
  children,
  feedback = [],
  onRemoveFeedback,
}: Props) {
  const { t } = useTranslation();
  const [uploading, setUploading] = useState(false);
  const busy = activity === 'submitting' || activity === 'running' || activity === 'stopping';
  const canSend =
    (value.trim().length > 0 || feedback.length > 0 || attachmentIds.length > 0) &&
    !busy &&
    !uploading;
  const label = workflowLabel || t('workspace.team');

  return (
    <div className="w-full">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (canSend) onSend();
        }}
      >
        <div
          className={cn(
            'group/composer relative rounded-2xl border bg-surface transition-[border-color,box-shadow]',
            'border-field-border/90',
            'has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:outline-offset-2 has-[textarea:focus-visible]:outline-focus',
            home ? 'px-5 pb-2 pt-5 shadow-composer' : 'px-4 pb-2 pt-4 shadow-composer',
          )}
        >
          {feedback.length ? (
            <ul
              className="mb-2.5 flex flex-col gap-1.5"
              aria-label={t('composer.feedbackAttached', { count: feedback.length })}
            >
              {feedback.map((item, index) => (
                <li
                  className="flex items-start gap-2.5 rounded-lg border border-hairline bg-surface-secondary px-3 py-2"
                  key={`${item.sourceRunId}/${item.file}/${item.path ?? item.uiId}/${item.text}`}
                >
                  <MessageSquare size={13} className="mt-0.5 shrink-0 text-accent" />
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-2">
                      <strong className="truncate text-caption font-medium text-foreground">
                        {item.tag ? `<${item.tag}>` : (item.uiId ?? item.path)}
                      </strong>
                      <span className="truncate text-micro text-muted">
                        {item.region ? `${item.region} · ` : ''}
                        {item.file} · {item.sourceRunId.slice(0, 8)}
                      </span>
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-caption leading-relaxed text-muted">
                      {item.comment}
                    </p>
                  </div>
                  <IconButton
                    size="xs"
                    aria-label={t('composer.removeFeedback', {
                      target: item.uiId ?? item.tag ?? item.path ?? '',
                    })}
                    onPress={() => onRemoveFeedback?.(index)}
                  >
                    <X size={13} />
                  </IconButton>
                </li>
              ))}
            </ul>
          ) : null}

          {onAttachmentsChange ? (
            <AttachmentPicker
              ids={attachmentIds}
              onChange={onAttachmentsChange}
              onBusy={setUploading}
            />
          ) : null}
          <TextArea
            id="design-input"
            rows={home ? 3 : 2}
            value={value}
            placeholder={busy ? t('composer.placeholderBusy') : t('composer.placeholder')}
            aria-label={t('composer.inputLabel')}
            maxLength={16000}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key === 'Enter' &&
                (event.metaKey || event.ctrlKey) &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault();
                if (canSend) onSend();
              }
            }}
            className={cn(
              'field-sizing-content block w-full resize-none rounded-none border-0 bg-transparent p-0 shadow-none text-body leading-[1.7] text-foreground',
              'placeholder:text-field-placeholder focus:outline-none focus:ring-0 focus:shadow-none',
              home ? 'min-h-[62px] max-h-[220px]' : 'min-h-[40px] max-h-[160px]',
            )}
          />

          <div className="mt-1 flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1 overflow-x-auto">
              <span className="flex min-w-0 shrink-0 items-center gap-1.5 pl-0.5 text-muted">
                <FileText size={13} strokeWidth={1.7} className="shrink-0" />
                <Select
                  compact
                  aria-label={t('composer.taskTypeLabel')}
                  value={taskType}
                  onChange={(value) => onTaskType?.(value as TaskType)}
                  options={TASK_TYPE_OPTIONS.map((item) => ({
                    value: item,
                    label: t(`composer.taskTypes.${item}`),
                  }))}
                />
              </span>
              <span className="mx-0.5 h-3 w-px shrink-0 bg-hairline-strong" />
              <span className="flex min-w-0 items-center gap-1.5 pl-0.5 text-muted">
                <Folder size={13} strokeWidth={1.7} className="shrink-0" />
                <Select
                  compact
                  aria-label={t('nav.projects')}
                  value={project}
                  onChange={(value) => (value === '__new__' ? onNewProject() : onProject(value))}
                  options={[
                    ...Array.from(
                      new Set(['default', ...projects.map((entry) => entry.slug), project]),
                    ).map((item) => {
                      const name = projects.find((entry) => entry.slug === item)?.name ?? item;
                      return {
                        value: item,
                        label:
                          item === 'default' && (name === '默认项目' || name === 'default')
                            ? t('nav.defaultProject')
                            : name,
                      };
                    }),
                    { value: '__new__', label: t('composer.newProject') },
                  ]}
                />
              </span>
              <span className="mx-0.5 h-3 w-px shrink-0 bg-hairline-strong" />
              <button
                type="button"
                className="flex h-7 min-w-0 max-w-[190px] items-center gap-1.5 rounded-md px-1.5 text-caption text-muted transition-colors duration-150 hover:bg-default hover:text-foreground"
                onClick={onWorkflow}
                title={t('composer.teamTitle')}
              >
                <Workflow size={13} strokeWidth={1.7} className="shrink-0" />
                <span className="truncate">{label}</span>
                <ChevronDown size={11} strokeWidth={2} className="shrink-0 opacity-70" />
              </button>
            </div>

            {busy ? (
              <button
                type="button"
                className="grid size-8 shrink-0 place-items-center rounded-full bg-foreground text-background transition-opacity duration-150 hover:opacity-85 disabled:opacity-45"
                title={
                  activity === 'submitting'
                    ? t('conversation.submitting')
                    : activity === 'stopping'
                      ? t('composer.stopping')
                      : `${t('composer.stop')} ⌘.`
                }
                aria-label={t('composer.stop')}
                disabled={activity !== 'running'}
                onClick={onStop}
              >
                {activity === 'running' ? (
                  <Square size={11} fill="currentColor" />
                ) : (
                  <LoaderCircle size={15} className="animate-spin" />
                )}
              </button>
            ) : (
              <button
                type="submit"
                className="grid size-8 shrink-0 place-items-center rounded-full bg-foreground text-background transition-[opacity,transform] duration-150 hover:opacity-85 active:scale-[0.96] disabled:bg-default disabled:text-muted disabled:opacity-100"
                aria-label={t('composer.send')}
                title={`${t('composer.send')} ⌘↵`}
                disabled={!canSend}
              >
                <ArrowUp size={17} strokeWidth={2.2} />
              </button>
            )}
          </div>
          <div className="mt-2 border-t border-hairline">{children}</div>
        </div>
      </form>
      {home ? (
        <p className="mt-2.5 px-1 text-center text-micro text-muted">
          {t('composer.shortcutHint')}
        </p>
      ) : null}
    </div>
  );
}

export function ErrorBanner({ message, onClose }: { message: string; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <div
      className="mb-2 flex items-start gap-2.5 rounded-xl border border-danger/25 bg-danger-soft px-3.5 py-2.5 text-caption leading-relaxed text-danger-soft-foreground"
      role="alert"
    >
      <span className="min-w-0 flex-1">{message}</span>
      <IconButton size="xs" aria-label={t('composer.dismissError')} onPress={onClose}>
        <X size={13} />
      </IconButton>
    </div>
  );
}
