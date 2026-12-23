import {
  Check,
  ChevronDown,
  CircleDashed,
  CirclePause,
  LoaderCircle,
  TriangleAlert,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { duration } from '../lib/format';
import { type ActivityRound, activityFromEvents, runUsageFromEvents } from '../lib/run-activity';
import { cn } from '../lib/utils';
import type { RunUsage, RunView } from '../types';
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

function TokenSummary({ usage }: { usage: RunUsage }) {
  const { t, i18n } = useTranslation();
  if (usage.calls === 0) return null;
  const format = (value: number) => new Intl.NumberFormat(i18n.language).format(value);
  const breakdown = [
    { key: 'tokenInput', value: usage.input },
    { key: 'tokenOutput', value: usage.output },
    { key: 'tokenCacheRead', value: usage.cacheRead },
    { key: 'tokenCacheWrite', value: usage.cacheWrite },
    { key: 'tokenReasoning', value: usage.reasoning },
  ].filter((part) => part.value > 0);
  return (
    <details className="group/tokens mt-3">
      <summary className="flex cursor-pointer list-none items-center gap-2 text-micro text-muted">
        <span>
          {t('activity.tokenBreakdown')} · {t('activity.tokenCalls', { count: usage.calls })} ·{' '}
          {t('activity.tokenTotal', { tokens: format(usage.totalTokens) })}
        </span>
        <ChevronDown
          size={11}
          className="shrink-0 transition-transform group-open/tokens:rotate-180"
        />
      </summary>
      {breakdown.length ? (
        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-micro text-muted">
          {breakdown.map((part) => (
            <span key={part.key}>{t(`activity.${part.key}`, { tokens: format(part.value) })}</span>
          ))}
        </div>
      ) : null}
    </details>
  );
}

function ToolDetail({
  label,
  text,
  truncated,
  pending,
  error,
}: {
  label: string;
  text?: string;
  truncated: boolean;
  pending?: boolean;
  error?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <section>
      <h5 className="text-micro font-medium text-muted">{label}</h5>
      {pending ? (
        <p className="mt-1 text-micro text-muted">{t('activity.toolPendingResult')}</p>
      ) : text !== undefined && text.length > 0 ? (
        <>
          <pre
            className={cn(
              'mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md border border-hairline bg-workspace p-2 font-mono text-micro',
              error ? 'text-danger' : 'text-foreground',
            )}
          >
            {text}
          </pre>
          {truncated ? (
            <p className="mt-1 text-micro text-muted">{t('activity.truncated')}</p>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

function RoundDetails({ rounds }: { rounds: readonly ActivityRound[] }) {
  const { t, i18n } = useTranslation();
  if (rounds.length === 0) return null;
  const format = (value: number) => new Intl.NumberFormat(i18n.language).format(value);
  return (
    <details className="group/rounds mt-3">
      <summary className="flex cursor-pointer list-none items-center gap-2 text-micro text-muted">
        <span>{t('activity.rounds', { count: rounds.length })}</span>
        <ChevronDown
          size={11}
          className="shrink-0 transition-transform group-open/rounds:rotate-180"
        />
      </summary>
      <div className="mt-2 space-y-2">
        {rounds.map((round, roundIndex) => {
          const { turn, compaction } = round;
          return (
            <details
              key={round.id}
              className="group/round rounded-lg border border-hairline bg-workspace"
            >
              <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-2 text-micro text-muted [&::-webkit-details-marker]:hidden">
                <span className="font-medium text-foreground">
                  {t('activity.round', { index: roundIndex + 1 })}
                </span>
                {turn?.model ? <span className="font-mono">{turn.model}</span> : null}
                {turn?.stopReason === 'error' ? (
                  <span className="text-warning">
                    {round.retry
                      ? t('activity.modelRetry', {
                          retry: round.retry.retry,
                          limit: round.retry.maxRetries,
                          seconds: round.retry.delayMs / 1000,
                        })
                      : t('activity.modelRequestFailed')}
                  </span>
                ) : null}
                {compaction ? (
                  <span
                    className={compaction.phase === 'failed' ? 'text-warning' : 'text-foreground'}
                  >
                    {t(`activity.compactionReason.${compaction.reason}`)} ·{' '}
                    {t(`activity.compactionState.${compaction.phase}`)}
                    {compaction.phase === 'completed' &&
                    compaction.estimatedTokensAfter !== undefined
                      ? t('activity.compactionEstimate', {
                          before: format(compaction.tokensBefore),
                          after: format(compaction.estimatedTokensAfter),
                        })
                      : null}
                  </span>
                ) : null}
                {turn !== undefined ? (
                  <span>{t('activity.tokenTotal', { tokens: format(turn.totalTokens) })}</span>
                ) : (
                  <span className="text-accent">{t('activity.roundInProgress')}</span>
                )}
                {round.tools.length > 0
                  ? t('conversation.toolCalls', { count: round.tools.length })
                  : null}
                <ChevronDown
                  size={11}
                  className="ml-auto shrink-0 transition-transform group-open/round:rotate-180"
                />
              </summary>
              <div className="space-y-3 border-t border-hairline px-3 py-2.5">
                {round.thinking.length > 0 ? (
                  <section>
                    <h4 className="text-micro font-medium text-muted">{t('activity.thinking')}</h4>
                    <div className="mt-1 whitespace-pre-wrap break-words text-caption leading-relaxed text-muted">
                      {round.thinking}
                    </div>
                  </section>
                ) : null}
                {round.text.length > 0 ? (
                  <section>
                    <h4 className="text-micro font-medium text-muted">
                      {t('activity.roundOutput')}
                    </h4>
                    <div className="mt-1 whitespace-pre-wrap break-words text-caption leading-relaxed text-foreground">
                      {round.text}
                    </div>
                  </section>
                ) : null}
                {round.tools.length > 0 ? (
                  <section>
                    <h4 className="text-micro font-medium text-muted">
                      {t('activity.toolDetails', { count: round.tools.length })}
                    </h4>
                    <div className="mt-1.5 space-y-1.5">
                      {round.tools.map((tool, toolIndex) => (
                        <details
                          key={`${tool.callId ?? tool.name}-${toolIndex}`}
                          className="group/tool rounded-md border border-hairline bg-surface"
                        >
                          <summary className="flex cursor-pointer list-none items-center gap-2 px-2.5 py-1.5 text-micro [&::-webkit-details-marker]:hidden">
                            <span className="font-mono font-medium text-foreground">
                              {tool.name}
                            </span>
                            {tool.target ? (
                              <span
                                className="min-w-0 flex-1 truncate text-muted"
                                title={tool.target}
                              >
                                {tool.target}
                              </span>
                            ) : (
                              <span className="flex-1" />
                            )}
                            <span className={tool.ok === false ? 'text-danger' : 'text-muted'}>
                              {tool.ok === false
                                ? t('activity.toolFailed')
                                : tool.phase === 'completed'
                                  ? tool.durationMs === undefined
                                    ? t('activity.toolSucceeded')
                                    : `${t('activity.toolSucceeded')} · ${duration(tool.durationMs, t)}`
                                  : t('activity.toolRunning')}
                            </span>
                            <ChevronDown
                              size={11}
                              className="shrink-0 text-muted transition-transform group-open/tool:rotate-180"
                            />
                          </summary>
                          <div className="space-y-2 border-t border-hairline px-2.5 py-2">
                            <ToolDetail
                              label={t('activity.toolInput')}
                              text={tool.input}
                              truncated={tool.inputTruncated === true}
                            />
                            <ToolDetail
                              label={t('activity.toolResult')}
                              text={tool.output}
                              truncated={tool.outputTruncated === true}
                              pending={tool.phase === 'started' && tool.output === undefined}
                              error={tool.ok === false}
                            />
                          </div>
                        </details>
                      ))}
                    </div>
                  </section>
                ) : null}
              </div>
            </details>
          );
        })}
      </div>
    </details>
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
  const { t, i18n } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const activities = activityFromEvents(view.events);
  const eventUsage = runUsageFromEvents(view.events);
  // A record loaded mid-run carries a snapshot; newer agent:turn events stay authoritative until
  // the run settles and the persisted roll-up catches up.
  const runUsage =
    view.record.usage !== undefined && view.record.usage.calls >= eventUsage.calls
      ? view.record.usage
      : eventUsage;
  const live = controllable && ['running', 'queued', 'paused'].includes(view.record.status);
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
  const heading = live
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
            {view.record.durationMs ? ` · ${duration(view.record.durationMs, t)}` : ''}
            {runUsage.calls > 0
              ? ` · ${t('activity.tokenCalls', { count: runUsage.calls })} · ${t(
                  'activity.tokenTotal',
                  { tokens: new Intl.NumberFormat(i18n.language).format(runUsage.totalTokens) },
                )}`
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
                    <TokenSummary usage={item.usage} />
                    <RoundDetails rounds={item.rounds} />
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
