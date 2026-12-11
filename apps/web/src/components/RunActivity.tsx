import {
  Check,
  ChevronDown,
  CircleDashed,
  CirclePause,
  LoaderCircle,
  Terminal,
  TriangleAlert,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { duration } from '../lib/format';
import { activityFromEvents } from '../lib/run-activity';
import { cn } from '../lib/utils';
import type { RunView } from '../types';
import { MarkdownContent } from './MarkdownContent';

function ExecutingTool({
  name,
  target,
  startedAt,
}: {
  name: string;
  target?: string;
  startedAt?: number;
}) {
  const { t } = useTranslation();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const elapsed = startedAt === undefined ? undefined : Math.max(0, now - startedAt);
  return (
    <div className="mt-3 rounded-lg border border-hairline bg-workspace p-3 text-caption">
      <p className="text-foreground">
        {t('activity.toolExecuting', { name })}
        {elapsed === undefined ? '' : ` · ${duration(elapsed, t)}`}
      </p>
      {target ? (
        <code className="mt-1 block whitespace-pre-wrap break-all text-micro text-muted">
          {target}
        </code>
      ) : null}
      {elapsed !== undefined && elapsed >= 60000 ? (
        <p className="mt-2 text-warning">{t('activity.toolWaiting')}</p>
      ) : null}
    </div>
  );
}

export function RunActivity({
  view,
  showTech,
  controllable,
}: {
  view: RunView;
  showTech: boolean;
  controllable: boolean;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const [replay, setReplay] = useState<number | null>(null);
  useEffect(() => {
    if (replay === null) return;
    const timer = setTimeout(
      () => setReplay(replay >= view.events.length ? null : replay + 1),
      380,
    );
    return () => clearTimeout(timer);
  }, [replay, view.events.length]);
  const activities = activityFromEvents(
    replay === null ? view.events : view.events.slice(0, replay),
  );
  const live =
    replay !== null ||
    (controllable && ['running', 'queued', 'paused'].includes(view.record.status));
  const completed = activities.filter((item) => item.terminal?.type === 'step:done').length;
  const latestOutput = activities.findLast((item) => item.text.trim());
  const visible = expanded
    ? activities
    : activities.filter(
        (item) =>
          item === latestOutput || (!item.terminal && live) || item.terminal?.type === 'step:fail',
      );
  const waitingQuestion = view.events.findLast((event) => event.type === 'question:asked');
  const waiting =
    waitingQuestion?.type === 'question:asked' &&
    !view.events.some(
      (event) =>
        (event.type === 'question:answered' || event.type === 'question:skipped') &&
        event.formId === waitingQuestion.formId,
    );
  const heading =
    replay !== null
      ? t('activity.demoLive')
      : live
        ? waiting
          ? t('conversation.waitingSelection')
          : t('activity.working')
        : t('activity.record');
  return (
    <section
      className="mt-6 rounded-xl border border-hairline-strong bg-surface shadow-card"
      aria-label={t('activity.title')}
    >
      <div className="flex items-center gap-3 px-4 py-4">
        <span
          className={cn(
            'grid size-9 shrink-0 place-items-center rounded-lg',
            live ? 'bg-accent-soft text-accent' : 'bg-surface-secondary text-muted',
          )}
        >
          {live ? (
            waiting ? (
              <CirclePause size={17} />
            ) : (
              <LoaderCircle size={17} className="animate-spin" />
            )
          ) : view.record.status === 'done' ? (
            <Check size={17} />
          ) : view.record.status === 'failed' ? (
            <TriangleAlert size={17} className="text-danger" />
          ) : (
            <CirclePause size={17} />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-label font-medium">{heading}</h3>
          <p className="mt-0.5 text-micro text-muted">
            {completed === 0 && !live && view.record.status === 'failed'
              ? t('activity.notCompleted')
              : t('activity.completed', { count: completed })}
            {replay === null && view.record.durationMs
              ? ` · ${duration(view.record.durationMs, t)}`
              : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setExpanded(!expanded)}
          aria-expanded={expanded}
          className="flex h-8 items-center gap-1.5 rounded-md px-2 text-caption text-muted transition-colors hover:bg-default hover:text-foreground"
        >
          {expanded ? t('activity.collapse') : t('activity.all', { count: activities.length })}
          <ChevronDown size={13} className={cn('transition-transform', expanded && 'rotate-180')} />
        </button>
      </div>
      {view.record.id === 'demo-airline' ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline px-4 py-2.5">
          <span className="text-micro text-muted">{t('activity.demoLiveHint')}</span>
          <button
            type="button"
            className="rounded-md px-2 py-1 text-caption font-medium text-accent hover:bg-accent-soft"
            onClick={() => {
              setReplay(replay === null ? 0 : null);
              setExpanded(false);
            }}
          >
            {replay === null ? t('activity.replay') : t('composer.stop')}
          </button>
        </div>
      ) : null}
      {visible.length ? (
        <ol className="mx-4 mb-4 border-t border-hairline pt-1">
          {visible.map((item) => {
            const done = item.terminal?.type === 'step:done';
            const failed = item.terminal?.type === 'step:fail';
            const skipped = item.terminal?.type === 'step:skip';
            const running = !item.terminal && live && !waiting;
            const status = done
              ? t('conversation.completed')
              : failed
                ? t('conversation.failed')
                : skipped
                  ? t('conversation.skipped')
                  : running
                    ? t('conversation.inProgress')
                    : waiting && live
                      ? t('conversation.waitingSelection')
                      : t('activity.interrupted');
            const text = item.text
              .replace(/<question-form\b[\s\S]*?(?:<\/question-form>|$)/g, '')
              .trim();
            return (
              <li key={item.id} className="relative border-b border-hairline last:border-0">
                <details
                  className="group/activity"
                  open={item === latestOutput || running || failed || undefined}
                >
                  <summary className="flex cursor-pointer list-none items-center gap-3 py-3.5 text-caption [&::-webkit-details-marker]:hidden">
                    <span
                      className={cn(
                        'grid size-6 shrink-0 place-items-center rounded-full',
                        done
                          ? 'bg-success-soft text-success'
                          : failed
                            ? 'bg-danger-soft text-danger'
                            : 'bg-surface-secondary text-muted',
                      )}
                    >
                      {done ? (
                        <Check size={12} />
                      ) : failed ? (
                        <TriangleAlert size={12} />
                      ) : running ? (
                        <LoaderCircle size={12} className="animate-spin text-accent" />
                      ) : (
                        <CircleDashed size={12} />
                      )}
                    </span>
                    {/* A step is identified by its id, so the client owns the label: the server
                        title stays as the fallback for ids this build does not know. */}
                    <span className="min-w-0 flex-1 font-medium text-foreground">
                      {t(`steps.${item.step}`, { defaultValue: item.title })}
                    </span>
                    <span
                      className={cn(
                        'shrink-0 text-micro',
                        failed ? 'text-danger' : running ? 'text-accent' : 'text-muted',
                      )}
                    >
                      {done && item.terminal?.type === 'step:done'
                        ? duration(item.terminal.ms, t)
                        : status}
                    </span>
                    {skipped ? (
                      <span className="hidden max-w-[42%] shrink-0 truncate text-micro text-muted sm:block">
                        {item.terminal?.type === 'step:skip' ? item.terminal.reason : ''}
                      </span>
                    ) : null}
                    <ChevronDown
                      size={12}
                      className="shrink-0 text-muted transition-transform group-open/activity:rotate-180"
                    />
                  </summary>
                  <div className="mb-4 ml-3 border-l border-hairline-strong pl-6">
                    {text ? (
                      <MarkdownContent content={text} />
                    ) : (
                      <p className="text-caption text-muted">
                        {item.terminal?.type === 'step:fail'
                          ? item.terminal.error
                          : item.terminal?.type === 'step:skip'
                            ? item.terminal.reason
                            : status}
                      </p>
                    )}
                    {item.tools.length ? (
                      <details className="mt-3">
                        <summary className="flex cursor-pointer list-none items-center gap-2 text-micro text-muted">
                          <Terminal size={12} />
                          {t('conversation.toolCalls', { count: item.tools.length })}
                          <ChevronDown size={11} />
                        </summary>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {item.tools.map((tool) => (
                            <code
                              key={`${tool.name}-${tool.target}-${tool.ok}`}
                              className={cn(
                                'max-w-[18rem] truncate rounded-md border border-hairline bg-workspace px-2 py-1 font-mono text-micro',
                                tool.ok === false ? 'text-danger' : 'text-muted',
                              )}
                              title={tool.target}
                            >
                              {tool.name}
                              {tool.target ? (
                                <span className="text-muted/70"> · {tool.target}</span>
                              ) : null}
                            </code>
                          ))}
                        </div>
                      </details>
                    ) : null}
                    {running
                      ? item.tools
                          .filter((tool) => tool.phase === 'started')
                          .map((tool) => (
                            <ExecutingTool
                              key={tool.callId}
                              name={tool.name}
                              target={tool.target}
                              startedAt={tool.startedAt}
                            />
                          ))
                      : null}
                  </div>
                </details>
              </li>
            );
          })}
        </ol>
      ) : null}
      {showTech ? (
        <pre className="m-4 max-h-48 overflow-auto rounded-lg bg-workspace p-3 text-micro text-muted">
          {view.events
            .filter((event) => event.type === 'prompt:cache')
            .map((event) => JSON.stringify(event))
            .join('\n') || t('conversation.noCacheEvents')}
        </pre>
      ) : null}
    </section>
  );
}
