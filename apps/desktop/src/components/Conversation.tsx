import { Checkbox, CheckboxGroup } from '@heroui/react';
import {
  ArrowDown,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Copy,
  FileCode2,
  FileJson2,
  FileText,
  RotateCcw,
} from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { duration } from '../lib/format';
import { combineQuestionAnswers } from '../lib/question-answers';
import type { Artifact, RenderingEvent, RunView } from '../types';
import { BrandMark as Mark } from './BrandMark';
import { RunActivity } from './RunActivity';
import { Button, IconButton, Textarea } from './ui';

type QuestionEvent = Extract<RenderingEvent, { type: 'question:asked' }>;

function QuestionForm({
  question,
  onAnswer,
}: {
  question: QuestionEvent;
  onAnswer: (answers: Record<string, string>) => Promise<void>;
}) {
  const { t } = useTranslation();
  const formId = useId();
  const [answers, setAnswers] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      question.questions
        .filter((item) => item.default)
        .map((item) => [
          item.id,
          item.type === 'text' && item.options.length === 0
            ? (item.default as string)
            : (item.default ?? '')
                .split('\n')
                .filter((value) => item.options.includes(value))
                .join('\n'),
        ]),
    ),
  );
  const [additions, setAdditions] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      question.questions
        .filter((item) => item.type !== 'text' || item.options.length > 0)
        .map((item) => [
          item.id,
          (item.default ?? '')
            .split('\n')
            .filter((value) => !item.options.includes(value))
            .join('\n'),
        ]),
    ),
  );
  const actions = question.formId.startsWith('design-approval')
    ? ['确认', '修改方案', '停止']
    : question.formId.startsWith('delivery-approval')
      ? ['确认交付', '继续修复', '停止']
      : question.formId.startsWith('retry-')
        ? ['重试', '停止']
        : question.formId.startsWith('recover-')
          ? ['继续', '停止']
          : [];
  const actionKeys: Record<string, string> = {
    确认: 'confirm',
    修改方案: 'modify',
    停止: 'stop',
    确认交付: 'deliver',
    继续修复: 'repair',
    重试: 'retry',
    继续: 'resume',
  };
  const selectedAction = actions.includes(answers.decision ?? '') ? answers.decision : undefined;
  const needsNotes = selectedAction === '修改方案';
  const decisionLabel = question.questions.find((item) => item.id === 'decision')?.label ?? '';
  const summary = question.formId.startsWith('design-approval')
    ? (decisionLabel.split('当前方案摘要：')[1] ?? decisionLabel)
    : '';
  const submittedAnswers = combineQuestionAnswers(question.questions, answers, additions);
  const [later, setLater] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const valid =
    question.questions.every((item) => !item.required || submittedAnswers[item.id]?.trim()) &&
    (!actions.length || !!selectedAction) &&
    (!needsNotes || !!answers.notes?.trim());

  if (later)
    return (
      <button
        type="button"
        className="mt-4 flex h-9 w-full items-center gap-2 rounded-lg border border-hairline bg-surface px-3 text-caption text-muted transition-colors hover:bg-surface-secondary hover:text-foreground"
        onClick={() => setLater(false)}
      >
        <CircleAlert size={14} />
        {t('conversation.questionsPending', { count: question.questions.length })}
        <ChevronDown size={13} className="ml-auto opacity-70" />
      </button>
    );

  return (
    <form
      className="mt-5 rounded-xl border border-hairline bg-surface p-4"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!valid || saving) return;
        setSaving(true);
        setError('');
        try {
          await onAnswer(submittedAnswers);
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : String(reason));
        } finally {
          setSaving(false);
        }
      }}
    >
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-accent-soft text-accent-soft-foreground">
          <CircleAlert size={13} />
        </span>
        <div className="min-w-0">
          <strong className="block text-label font-medium text-foreground">{question.title}</strong>
          <small className="mt-0.5 block text-micro leading-relaxed text-muted">
            {t(actions.length ? 'conversation.controlHelp' : 'conversation.answeringHelp')}
          </small>
        </div>
      </div>

      {summary ? (
        <details className="mt-4 rounded-lg border border-hairline px-3 py-2">
          <summary className="cursor-pointer text-label text-muted">
            {t('conversation.planSummary')}
          </summary>
          <p className="mt-3 whitespace-pre-wrap break-words text-caption leading-relaxed text-muted">
            {summary}
          </p>
        </details>
      ) : null}
      {actions.length && question.formId.startsWith('delivery-approval') ? (
        <p className="mt-3 text-caption text-muted">{t('conversation.acceptanceHelp')}</p>
      ) : null}
      {question.questions.map((item, index) => (
        <fieldset className="mt-4 border-0 p-0" key={item.id}>
          <legend className="text-caption font-medium text-foreground">
            {question.questions.length > 1 ? `${index + 1}. ` : ''}
            {item.id === 'decision' && actions.length ? t('conversation.nextAction') : item.label}
            {!item.required && !(item.id === 'notes' && needsNotes) ? (
              <span className="ml-1 font-normal text-muted">{t('conversation.optional')}</span>
            ) : null}
          </legend>
          {item.id === 'decision' && actions.length ? (
            <div className="mt-3 flex flex-wrap gap-2">
              {actions.map((action) => (
                <Button
                  key={action}
                  type="button"
                  variant={answers[item.id] === action ? 'ink' : 'outline'}
                  aria-pressed={answers[item.id] === action}
                  onPress={() => setAnswers({ ...answers, [item.id]: action })}
                >
                  {t(`conversation.controlChoices.${actionKeys[action]}`)}
                </Button>
              ))}
            </div>
          ) : item.type === 'text' && item.options.length === 0 ? (
            <Textarea
              className="mt-2"
              maxLength={2000}
              rows={3}
              value={answers[item.id] ?? ''}
              placeholder={
                item.id === 'notes' && actions.length
                  ? t(
                      needsNotes
                        ? 'conversation.changeNotesPlaceholder'
                        : 'conversation.optionalNotesPlaceholder',
                    )
                  : (item.placeholder ?? t('conversation.answerPlaceholder'))
              }
              onChange={(event) => setAnswers({ ...answers, [item.id]: event.target.value })}
            />
          ) : (
            <>
              <p className="mt-2 text-caption text-muted">{t('conversation.multiChoiceHelp')}</p>
              <CheckboxGroup
                aria-label={item.label}
                value={(answers[item.id] ?? '').split('\n').filter(Boolean)}
                onChange={(values) => setAnswers({ ...answers, [item.id]: values.join('\n') })}
                className="mt-3 gap-2"
              >
                {item.options.map((option) => (
                  <Checkbox
                    key={option}
                    value={option}
                    className="rounded-xl border border-hairline-strong bg-surface p-3 data-[selected]:border-accent/40 data-[selected]:bg-accent-soft"
                  >
                    <Checkbox.Content className="items-center gap-3">
                      <Checkbox.Control>
                        <Checkbox.Indicator />
                      </Checkbox.Control>
                      <span className="text-label">{option}</span>
                    </Checkbox.Content>
                  </Checkbox>
                ))}
              </CheckboxGroup>

              <label
                htmlFor={`${formId}-${item.id}-custom`}
                className="mt-3 block text-caption text-foreground"
              >
                {t('conversation.customAnswerLabel')}
                <Textarea
                  className="mt-2"
                  maxLength={2000}
                  rows={3}
                  id={`${formId}-${item.id}-custom`}
                  value={additions[item.id] ?? ''}
                  placeholder={t('conversation.customAnswerPlaceholder')}
                  onChange={(event) =>
                    setAdditions({ ...additions, [item.id]: event.target.value })
                  }
                />
              </label>
            </>
          )}
        </fieldset>
      ))}

      {error ? (
        <p className="mt-3 text-caption text-danger" role="alert">
          {error}
        </p>
      ) : null}
      <div className="mt-4 flex items-center justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onPress={() => setLater(true)}>
          {t('conversation.answerLater')}
        </Button>
        <Button type="submit" variant="ink" size="sm" isDisabled={!valid || saving}>
          {saving
            ? t('conversation.submitting')
            : actions.length
              ? selectedAction
                ? t(`conversation.controlSubmit.${actionKeys[selectedAction]}`)
                : t('conversation.chooseActionFirst')
              : t('conversation.submitAndContinue')}
          <ArrowUpRight size={14} />
        </Button>
      </div>
    </form>
  );
}

interface Props {
  artifacts: Artifact[];
  view: RunView;
  onArtifact: (name: string) => void;
  onAnswer: (answers: Record<string, string>) => Promise<void>;
  onRetry: () => void;
  showTech: boolean;
  previewOpen: boolean;
  controllable: boolean;
}

export function Conversation({
  view,
  artifacts,
  onArtifact,
  onAnswer,
  onRetry,
  showTech,
  controllable,
}: Props) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');
  // A finished run opens at its beginning; a live one keeps the latest step in view.
  const [following, setFollowing] = useState(
    view.record.status === 'running' || view.record.status === 'queued',
  );
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const { record, events } = view;
  const demo = record.id.startsWith('demo-');
  const question = events.findLast(
    (event): event is QuestionEvent => event.type === 'question:asked',
  );
  const answered = question
    ? events.some(
        (event) =>
          (event.type === 'question:answered' || event.type === 'question:skipped') &&
          event.formId === question.formId,
      )
    : false;
  const pending =
    question &&
    !answered &&
    controllable &&
    ['running', 'queued', 'paused'].includes(record.status);
  const busy = controllable && ['running', 'queued', 'paused'].includes(record.status);
  const detached = !controllable && ['running', 'queued', 'paused'].includes(record.status);
  const delivered = events.findLast((event) => event.type === 'run:done');
  const deliveredNames =
    delivered?.type === 'run:done'
      ? delivered.files
          .map((path) => (path.startsWith('/') ? (path.split(/[\\/]/).at(-1) as string) : path))
          .filter((name) => /\.(html|json|md)$/.test(name) && !name.includes('/'))
      : record.status === 'paused'
        ? artifacts
            .map((file) => file.name)
            .filter((name) => /\.(html|json|md)$/.test(name) && !name.includes('/'))
        : [];
  const hasFiles = deliveredNames.length > 0;
  const primaryFile = deliveredNames.find((name) => name.endsWith('.html')) ?? deliveredNames[0];
  const primaryArtifact = artifacts.find((file) => file.name === primaryFile);
  const fileLabels: Record<string, string> = {
    'tokens.json': t('conversation.tokensSpec'),
    'report.md': t('conversation.checkReport'),
    'conflicts.md': t('conversation.conflictNotes'),
    'design.json': t('conversation.designSource'),
  };
  const conclusion =
    record.status === 'paused'
      ? t('conversation.waitingAnswer')
      : record.status === 'done'
        ? hasFiles
          ? t('conversation.resultReady')
          : t('conversation.roundCompleted')
        : record.status === 'cancelled'
          ? t('conversation.designStopped')
          : record.status === 'failed'
            ? t('conversation.roundFailed')
            : detached
              ? t('conversation.noProcess')
              : pending
                ? t('conversation.waitingAnswer')
                : record.status === 'queued'
                  ? t('conversation.queued')
                  : t('conversation.expertsDone');

  // While the reader stays at the bottom, new content and late layout (dock measurement, fonts)
  // keep the latest state in view. Scrolling up releases the follow until they return.
  useEffect(() => {
    const element = scroller.current;
    if (following && element) element.scrollTop = element.scrollHeight;
  }, [events.length, following, busy]);
  useEffect(() => {
    const target = content.current;
    if (!target) return;
    const observer = new ResizeObserver(() => {
      const element = scroller.current;
      if (following && element) element.scrollTop = element.scrollHeight;
    });
    // Border-box matters: the dock's measured height arrives as padding, which the content box ignores.
    observer.observe(target, { box: 'border-box' });
    return () => observer.disconnect();
  }, [following]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(`${record.input}\n\n${conclusion}`);
      setCopyError('');
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (error) {
      setCopied(false);
      setCopyError(error instanceof Error ? error.message : String(error));
    }
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
        ref={scroller}
        onScroll={() => {
          const element = scroller.current;
          if (element)
            setFollowing(element.scrollHeight - element.scrollTop - element.clientHeight < 80);
        }}
      >
        <div
          ref={content}
          className="scene-enter mx-auto w-full max-w-[748px] px-8 pb-[calc(28px_+_var(--composer-dock,0px))] pt-7"
        >
          {demo ? (
            <div className="mb-6 flex items-center gap-1.5 text-micro text-muted">
              <span className="size-1 rounded-full bg-accent" />
              {t('conversation.demoIndicator')}
            </div>
          ) : null}

          {view.conversation?.turns.some((turn) => turn.id !== record.id) ? (
            <details className="mb-5 rounded-xl border border-hairline bg-surface px-5 py-4">
              <summary className="cursor-pointer text-label font-medium text-foreground">
                {t('conversation.memory', {
                  count: view.conversation.turns.filter((turn) => turn.id !== record.id).length,
                })}
              </summary>
              <ol className="mt-4 space-y-4">
                {view.conversation.turns
                  .filter((turn) => turn.id !== record.id)
                  .map((turn) => (
                    <li key={turn.id} className="border-l-2 border-accent/30 pl-4">
                      <p className="whitespace-pre-wrap text-body">{turn.input}</p>
                      {turn.answers.map((answer, index) => (
                        <p
                          key={`${turn.id}-${index}`}
                          className="mt-2 whitespace-pre-wrap text-label text-muted"
                        >
                          {answer}
                        </p>
                      ))}
                    </li>
                  ))}
              </ol>
            </details>
          ) : null}

          <div className="mb-8 rounded-xl border border-hairline bg-surface-secondary px-5 py-4">
            <p className="whitespace-pre-wrap text-body text-foreground">
              {record.id === 'demo-airline'
                ? t('conversation.demoRequestAirline')
                : record.id === 'demo-question'
                  ? t('conversation.demoRequestPortfolio')
                  : record.input}
            </p>
          </div>

          <article>
            <div className="mb-5 flex items-center gap-2.5">
              <Mark size={20} />
              <strong className="text-label font-semibold tracking-[-0.01em]">Rendering</strong>
              <span className="text-micro text-muted">{t('conversation.designPartner')}</span>
            </div>

            <h2 className="text-balance text-title font-semibold leading-snug tracking-[-0.018em]">
              {conclusion}
            </h2>
            {record.status === 'done' && hasFiles ? (
              <p className="mt-2 max-w-[620px] text-pretty text-body leading-[1.75] text-muted">
                {demo ? t('conversation.demoAirlineConclusion') : t('conversation.doneConclusion')}
              </p>
            ) : busy ? (
              <p className="mt-2 max-w-[620px] text-pretty text-body leading-[1.75] text-muted">
                {pending
                  ? t('conversation.answeringHelp')
                  : record.status === 'queued'
                    ? t('conversation.queued')
                    : t('conversation.busyIntro')}
              </p>
            ) : (
              <p className="mt-2 max-w-[620px] text-pretty text-body leading-[1.75] text-muted">
                {detached
                  ? t('conversation.noProcess')
                  : record.status === 'cancelled'
                    ? t('conversation.designStopped')
                    : record.status === 'done'
                      ? t('conversation.roundCompleted')
                      : record.error || t('conversation.retryHint')}
              </p>
            )}

            <RunActivity view={view} showTech={showTech} controllable={controllable} />

            {pending ? (
              <QuestionForm key={question.formId} question={question} onAnswer={onAnswer} />
            ) : answered ? (
              <div className="mt-4 flex items-center gap-1.5 text-caption text-success">
                <Check size={13} />
                {events.some(
                  (event) =>
                    event.type === 'question:answered' && event.formId === question?.formId,
                )
                  ? t('conversation.answeredAligned')
                  : t('conversation.skippedContinue')}
              </div>
            ) : null}

            {(record.status === 'done' || record.status === 'paused') && hasFiles ? (
              <>
                {demo ? (
                  <div className="mt-6">
                    <h3 className="text-label font-medium">{t('conversation.highlights')}</h3>
                    <ul className="mt-2.5 flex flex-col gap-1.5">
                      {(['brand', 'booking', 'journey'] as const).map((item) => (
                        <li
                          key={item}
                          className="relative pl-3.5 text-body leading-[1.85] text-muted before:absolute before:left-0 before:top-[0.62em] before:size-[3px] before:rounded-full before:bg-muted/50"
                        >
                          <strong className="font-medium text-foreground">
                            {t(`conversation.highlight.${item}.title`)}
                          </strong>{' '}
                          {t(`conversation.highlight.${item}.body`)}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                <button
                  type="button"
                  className="group mt-5 flex w-full items-center gap-3.5 rounded-xl border border-hairline bg-surface p-3 text-left transition-[background-color,border-color] duration-150 hover:border-hairline-strong hover:bg-surface-secondary"
                  onClick={() => onArtifact(primaryFile)}
                >
                  <span className="grid size-10 shrink-0 place-items-center rounded-lg border border-hairline bg-surface-secondary text-muted transition-colors group-hover:text-foreground">
                    <FileCode2 size={19} strokeWidth={1.6} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-label font-medium">
                      {demo
                        ? t('nav.demoAirline')
                        : primaryFile?.endsWith('.html')
                          ? t('conversation.openPreview')
                          : primaryFile}
                    </span>
                    <small className="mt-0.5 flex items-center gap-1.5 text-micro text-muted">
                      <span>{primaryFile}</span>
                      {primaryArtifact ? (
                        <>
                          <span className="opacity-50">·</span>
                          <span>{(primaryArtifact.bytes / 1024).toFixed(1)} KB</span>
                        </>
                      ) : null}
                    </small>
                  </span>
                  <span className="flex shrink-0 items-center gap-1 text-caption text-muted transition-colors group-hover:text-foreground">
                    {t('workspace.preview')}
                    <ArrowUpRight size={13} />
                  </span>
                </button>

                {deliveredNames.filter((name) => name !== primaryFile).length ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {deliveredNames
                      .filter((name) => name !== primaryFile)
                      .map((name) => (
                        <button
                          type="button"
                          key={name}
                          onClick={() => onArtifact(name)}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-hairline bg-surface px-2.5 text-caption text-muted transition-colors hover:border-hairline-strong hover:text-foreground"
                        >
                          {name.endsWith('.json') ? (
                            <FileJson2 size={13} strokeWidth={1.7} />
                          ) : (
                            <FileText size={13} strokeWidth={1.7} />
                          )}
                          <span>{fileLabels[name] ?? name}</span>
                        </button>
                      ))}
                  </div>
                ) : null}

                {record.summary && deliveredNames.includes('report.md') ? (
                  <button
                    type="button"
                    className="mt-2 flex h-8 items-center gap-2 rounded-lg px-1 text-caption transition-colors hover:text-foreground"
                    onClick={() => onArtifact('report.md')}
                  >
                    <Check size={13} className="text-success" />
                    <span className="text-success">
                      {t('conversation.checksPassed', { count: record.summary.pass })}
                    </span>
                    {record.summary.warn ? (
                      <>
                        <span className="text-muted/50">·</span>
                        <span className="text-warning">
                          {t('conversation.checksWarn', { count: record.summary.warn })}
                        </span>
                      </>
                    ) : null}
                    {record.summary.fail ? (
                      <>
                        <span className="text-muted/50">·</span>
                        <span className="text-danger">
                          {t('conversation.checksFail', { count: record.summary.fail })}
                        </span>
                      </>
                    ) : null}
                    <ChevronRight size={12} className="text-muted" />
                  </button>
                ) : null}

                <p className="mt-5 text-caption leading-[1.8] text-muted">
                  {t('conversation.closingPrompt')}
                </p>
              </>
            ) : record.status === 'failed' || record.status === 'cancelled' ? (
              <Button className="mt-4" variant="outline" size="sm" onPress={onRetry}>
                <RotateCcw size={13} />
                {t('conversation.retryEdit')}
              </Button>
            ) : null}

            {!busy ? (
              <div className="mt-4 flex items-center gap-0.5">
                <IconButton
                  size="xs"
                  title={copied ? t('conversation.copied') : t('conversation.copySummary')}
                  aria-label={t('conversation.copySummary')}
                  onPress={copy}
                >
                  {copied ? <Check size={13} /> : <Copy size={13} />}
                </IconButton>
                <IconButton
                  size="xs"
                  title={t('conversation.refillInput')}
                  aria-label={t('conversation.refillInput')}
                  onPress={onRetry}
                >
                  <RotateCcw size={13} />
                </IconButton>
                <span className="ml-1.5 text-micro text-muted">
                  {duration(record.durationMs, t)}
                </span>
              </div>
            ) : null}
            {copyError ? (
              <p className="mt-2 text-caption text-danger" role="alert">
                {copyError}
              </p>
            ) : null}
          </article>
        </div>
      </div>
      {!following && busy ? (
        <button
          type="button"
          className="absolute bottom-[calc(var(--composer-dock,0px)+14px)] left-1/2 z-10 flex h-8 -translate-x-1/2 items-center gap-1.5 rounded-full border border-hairline bg-surface px-3 text-caption text-muted shadow-[0_8px_24px_rgb(0_0_0/0.12)] transition-colors hover:text-foreground"
          onClick={() => setFollowing(true)}
        >
          <ArrowDown size={13} />
          {t('conversation.backToLatest')}
        </button>
      ) : null}
    </div>
  );
}
