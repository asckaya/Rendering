import {
  ArrowDown,
  ArrowUpRight,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Code2,
  Copy,
  FileCode2,
  FileJson2,
  FileText,
  RotateCcw,
  Sparkles,
  TriangleAlert,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { type Artifact, duration, type RenderingEvent, type RunView, statusLabels } from '../types';
import { BrandMark as Mark } from './BrandMark';

type QuestionEvent = Extract<RenderingEvent, { type: 'question:asked' }>;

function QuestionForm({
  question,
  onAnswer,
}: {
  question: QuestionEvent;
  onAnswer: (answers: Record<string, string>) => Promise<void>;
}) {
  const [answers, setAnswers] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      question.questions
        .filter((item) => item.default)
        .map((item) => [item.id, item.default ?? '']),
    ),
  );
  const [later, setLater] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const valid = question.questions.every((item) => !item.required || answers[item.id]?.trim());
  if (later)
    return (
      <button type="button" className="question-later" onClick={() => setLater(false)}>
        <CircleAlert size={16} />
        {question.questions.length} 个待回答问题
        <ChevronDown size={14} />
      </button>
    );
  return (
    <form
      className="question-form"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          setLater(true);
        }
        if (
          (event.metaKey || event.ctrlKey) &&
          event.key === 'Enter' &&
          !event.nativeEvent.isComposing
        ) {
          event.preventDefault();
          if (valid && !saving) event.currentTarget.requestSubmit();
        }
      }}
      onSubmit={async (event) => {
        event.preventDefault();
        if (!valid || saving) return;
        setSaving(true);
        setError('');
        try {
          await onAnswer(answers);
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : String(reason));
        } finally {
          setSaving(false);
        }
      }}
    >
      <div className="question-heading">
        <span className="question-symbol">
          <Sparkles size={16} />
        </span>
        <div>
          <strong>{question.title}</strong>
          <small>你的选择会帮助我们确定设计方向。</small>
        </div>
      </div>
      {question.questions.map((item, index) => (
        <fieldset key={item.id}>
          <legend>
            {question.questions.length > 1 ? `${index + 1}. ` : ''}
            {item.label}
            {!item.required ? <span className="muted">（可选）</span> : null}
          </legend>
          {item.type === 'text' ? (
            <textarea
              maxLength={500}
              rows={3}
              value={answers[item.id] ?? ''}
              placeholder={item.placeholder ?? '说说你的想法…'}
              onChange={(event) => setAnswers({ ...answers, [item.id]: event.target.value })}
            />
          ) : (
            item.options.map((option) => (
              <label
                className={`question-option ${(item.type === 'multi' ? (answers[item.id] ?? '').split('\n').includes(option) : answers[item.id] === option) ? 'checked' : ''}`}
                key={option}
              >
                <input
                  type={item.type === 'multi' ? 'checkbox' : 'radio'}
                  name={item.id}
                  checked={
                    item.type === 'multi'
                      ? (answers[item.id] ?? '').split('\n').includes(option)
                      : answers[item.id] === option
                  }
                  onChange={(event) =>
                    setAnswers({
                      ...answers,
                      [item.id]:
                        item.type === 'multi'
                          ? (event.target.checked
                              ? [...(answers[item.id]?.split('\n').filter(Boolean) ?? []), option]
                              : (answers[item.id] ?? '')
                                  .split('\n')
                                  .filter((value) => value !== option)
                            ).join('\n')
                          : option,
                    })
                  }
                />
                <span>{option}</span>
              </label>
            ))
          )}
        </fieldset>
      ))}
      {error ? (
        <p role="alert" className="form-error">
          {error}
        </p>
      ) : null}
      <div className="question-actions">
        <button type="button" className="text-button" onClick={() => setLater(true)}>
          稍后回答
        </button>
        <button type="submit" className="primary-button" disabled={!valid || saving}>
          {saving ? '提交中…' : '提交并继续'}
          <ArrowUpRight size={15} />
        </button>
      </div>
    </form>
  );
}

function StepDetails({ events, showTech }: { events: RenderingEvent[]; showTech: boolean }) {
  const starts = events.filter(
    (event): event is Extract<RenderingEvent, { type: 'step:start' }> =>
      event.type === 'step:start',
  );
  const unique = starts.filter(
    (event, index) => starts.findIndex((item) => item.step === event.step) === index,
  );
  return (
    <div className="step-details">
      {unique.map((step) => {
        const terminal = events.findLast(
          (event) =>
            (event.type === 'step:done' ||
              event.type === 'step:fail' ||
              event.type === 'step:skip') &&
            event.step === step.step,
        );
        const isDone = terminal?.type === 'step:done';
        const deltas = events
          .filter(
            (event): event is Extract<RenderingEvent, { type: 'agent:delta' }> =>
              event.type === 'agent:delta' && event.step === step.step,
          )
          .map((event) => event.text)
          .join('');
        const tools = events.filter(
          (event): event is Extract<RenderingEvent, { type: 'agent:tool' }> =>
            event.type === 'agent:tool' && event.step === step.step,
        );
        return (
          <details className="step-detail" key={step.step} open={!terminal || undefined}>
            <summary>
              <span
                className={`step-shape ${isDone ? 'done' : terminal?.type === 'step:fail' ? 'failed' : terminal?.type === 'step:skip' ? 'skipped' : 'active'}`}
              >
                {isDone ? <Check size={11} /> : null}
              </span>
              <span>{step.title}</span>
              <small className="step-time">
                {terminal?.type === 'step:done'
                  ? duration(terminal.ms)
                  : terminal?.type === 'step:skip'
                    ? '已跳过'
                    : terminal?.type === 'step:fail'
                      ? '未完成'
                      : '进行中'}
              </small>
              <ChevronDown size={13} className="step-chevron" />
            </summary>
            {deltas ? (
              <pre className="stream-text">
                {deltas.replace(/<question-form\b[\s\S]*?(?:<\/question-form>|$)/g, '')}
              </pre>
            ) : (
              <p className="step-summary">
                {isDone
                  ? '此步骤已完成。'
                  : terminal?.type === 'step:fail'
                    ? terminal.error
                    : terminal?.type === 'step:skip'
                      ? terminal.reason
                      : '正在处理…'}
              </p>
            )}
            {tools.length ? (
              <details className="tool-group">
                <summary>
                  <Code2 size={13} />
                  {tools.length} 次工具调用
                  <ChevronRight size={12} />
                </summary>
                <div>
                  {tools.map((tool, index) => (
                    <code key={`${tool.name}-${index}`}>{tool.name}</code>
                  ))}
                </div>
              </details>
            ) : null}
          </details>
        );
      })}
      {events
        .filter(
          (event) =>
            event.type === 'step:skip' && !starts.some((start) => start.step === event.step),
        )
        .map((event) =>
          event.type === 'step:skip' ? (
            <div className="skipped-step" key={event.step}>
              {event.step} · 跳过 · {event.reason}
            </div>
          ) : null,
        )}
      {showTech ? (
        <pre className="tech-events">
          {events
            .filter((event) => event.type === 'prompt:cache')
            .map((event) => JSON.stringify(event))
            .join('\n') || '暂无缓存事件。'}
        </pre>
      ) : null}
    </div>
  );
}

function ExecutionProgress({ view, onOpen }: { view: RunView; onOpen: () => void }) {
  const steps = new Map<
    string,
    { title: string; status: 'running' | 'done' | 'failed' | 'skipped' }
  >();
  for (const event of view.events) {
    if (event.type === 'step:start')
      steps.set(event.step, { title: event.title, status: 'running' });
    else if (
      event.type === 'step:done' ||
      event.type === 'step:fail' ||
      event.type === 'step:skip'
    ) {
      const previous = steps.get(event.step);
      steps.set(event.step, {
        title: previous?.title ?? event.step,
        status:
          event.type === 'step:done' ? 'done' : event.type === 'step:fail' ? 'failed' : 'skipped',
      });
    }
  }
  if (!steps.size) return null;
  return (
    <button
      type="button"
      className="execution-progress"
      onClick={onOpen}
      aria-label="展开实际执行步骤"
    >
      <span className="execution-tracks">
        {[...steps].map(([id, step]) => (
          <i key={id} className={step.status} title={step.title} />
        ))}
      </span>
      <span>
        查看协作过程
        <ChevronRight size={12} />
      </span>
    </button>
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
  previewOpen,
  controllable,
}: Props) {
  const [stepsOpen, setStepsOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');
  const [following, setFollowing] = useState(
    view.record.status === 'running' || view.record.status === 'queued',
  );
  const scroller = useRef<HTMLDivElement>(null);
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
    (record.status === 'running' || record.status === 'queued');
  const doneCount = events.filter((event) => event.type === 'step:done').length;
  const latest = events.findLast((event) => event.type === 'step:start');
  const busy = controllable && (record.status === 'running' || record.status === 'queued');
  const detached = !controllable && (record.status === 'running' || record.status === 'queued');
  const delivered = events.findLast((event) => event.type === 'run:done');
  const deliveredNames =
    delivered?.type === 'run:done'
      ? delivered.files
          .map((path) => (path.startsWith('/') ? (path.split(/[\\/]/).at(-1) as string) : path))
          .filter((name) => /\.(html|json|md)$/.test(name) && !name.includes('/'))
      : [];
  const hasFiles = deliveredNames.length > 0;
  const primaryFile = deliveredNames.find((name) => name.endsWith('.html')) ?? deliveredNames[0];
  const primaryArtifact = artifacts.find((file) => file.name === primaryFile);
  const fileLabels: Record<string, string> = {
    'tokens.json': '设计规范',
    'report.md': '检查报告',
    'conflicts.md': '协作分歧',
    'design.json': '设计源',
  };
  const conclusion =
    record.status === 'done'
      ? hasFiles
        ? '这一轮的结果已准备好。'
        : '这一轮已完成。'
      : record.status === 'cancelled'
        ? '设计已停止。'
        : record.status === 'failed'
          ? '这一轮暂时没能完成。'
          : detached
            ? '这条历史任务没有正在执行的进程。'
            : pending
              ? '开始之前，想和你确认一下。'
              : record.status === 'queued'
                ? '已加入项目队列。'
                : '团队正在根据任务协作处理。你可以随时展开查看实际执行的步骤。';

  useEffect(() => {
    if (following && busy && scroller.current)
      scroller.current.scrollTop = scroller.current.scrollHeight;
  }, [events.length, following, busy]);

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
    <div className={`conversation ${previewOpen ? 'with-preview' : ''}`}>
      <div
        className="conversation-scroll"
        ref={scroller}
        onScroll={() => {
          const element = scroller.current;
          if (element)
            setFollowing(element.scrollHeight - element.scrollTop - element.clientHeight < 80);
        }}
      >
        <div className="conversation-content">
          {demo ? (
            <div className="demo-indicator">
              <span className="mini-dot" />
              演示任务 · 不会调用模型或消耗额度
            </div>
          ) : null}
          <div className="user-message">
            <p>{record.input}</p>
          </div>
          <article className="assistant-message">
            <div className="assistant-name">
              <Mark size={25} />
              <strong>Rendering</strong>
              <span>设计伙伴</span>
            </div>
            <h2>{conclusion}</h2>
            {record.status === 'done' && hasFiles ? (
              <p className="assistant-intro">
                {demo
                  ? '我以东航的品牌红为点睛，用更轻盈的留白和自然色彩，让航班预订与旅行灵感各得其所。'
                  : '这一轮的设计与检查已完成。你可以打开交付文件查看结果，或描述想调整的地方，开始下一轮。'}
              </p>
            ) : busy ? (
              <p className="assistant-intro">
                {pending
                  ? '这个选择会影响页面的整体表达。选一个更接近你想法的方向就好。'
                  : record.status === 'queued'
                    ? '同一项目的上一轮结束后，会自动开始这一轮设计。'
                    : '团队会依次理解需求、制定视觉方案、实现页面，再一起检查细节。你可以随时展开查看进度。'}
              </p>
            ) : (
              <p className="assistant-intro">
                {detached
                  ? '客户端已不再执行这条旧任务。你可以查看已记录的步骤，或将需求填回输入框后重新发起。'
                  : record.status === 'cancelled'
                    ? '已保留停止前的内容。准备好以后，可以重新发起一轮设计。'
                    : record.status === 'done'
                      ? demo
                        ? '澄清表单的演示已完成。真实运行会根据你的选择，继续后面的页面设计。'
                        : '这一轮已完成，当前没有可预览的文件。你可以展开步骤查看详情。'
                      : record.error || '你可以调整需求，再试一次。'}
              </p>
            )}
            <div className="process-card">
              <button
                type="button"
                className="process-summary"
                onClick={() => setStepsOpen(!stepsOpen)}
                aria-expanded={stepsOpen}
              >
                <span className={`process-icon ${busy ? 'processing' : ''}`}>
                  {record.status === 'done' ? (
                    <CheckCheck size={17} />
                  ) : record.status === 'failed' ? (
                    <TriangleAlert size={17} />
                  ) : (
                    <Sparkles size={17} />
                  )}
                </span>
                <span>
                  {pending
                    ? '等待你的选择'
                    : record.status === 'done'
                      ? demo && !hasFiles
                        ? '澄清演示已完成'
                        : '专家团队已完成协作'
                      : latest?.type === 'step:start'
                        ? latest.title
                        : statusLabels[record.status]}
                  <small>
                    {record.status === 'done'
                      ? `${doneCount} 个步骤 · ${duration(record.durationMs)}`
                      : `${doneCount} 个步骤已完成`}
                  </small>
                </span>
                <ChevronDown size={15} className={stepsOpen ? 'rotate' : ''} />
              </button>
              <ExecutionProgress view={view} onOpen={() => setStepsOpen(!stepsOpen)} />
              {stepsOpen ? <StepDetails events={events} showTech={showTech} /> : null}
            </div>
            {pending ? (
              <QuestionForm key={question.formId} question={question} onAnswer={onAnswer} />
            ) : answered ? (
              <div className="answered-note">
                <Check size={14} />
                {events.some(
                  (event) =>
                    event.type === 'question:answered' && event.formId === question?.formId,
                )
                  ? '已收到你的选择，设计方向已对齐。'
                  : '澄清已跳过，按已有需求继续。'}
              </div>
            ) : null}
            {record.status === 'done' && hasFiles ? (
              <>
                {demo ? (
                  <div className="design-notes">
                    <h3>这次设计的几个重点</h3>
                    <ul>
                      <li>
                        <strong>品牌感，更克制。</strong>{' '}
                        让东航红出现在关键操作上，保留熟悉的品牌辨识度。
                      </li>
                      <li>
                        <strong>预订，一步到位。</strong> 搜索区前置，减少找到航班前的操作。
                      </li>
                      <li>
                        <strong>给旅行一点想象。</strong> 用目的地卡片，把功能与出发的期待连起来。
                      </li>
                    </ul>
                  </div>
                ) : null}
                <button
                  type="button"
                  className="artifact-card"
                  onClick={() => onArtifact(primaryFile)}
                >
                  <span className="file-icon">
                    <FileCode2 size={24} strokeWidth={1.5} />
                  </span>
                  <span>
                    <strong>
                      {demo
                        ? '东方航空 · 官网首页'
                        : primaryFile?.endsWith('.html')
                          ? '查看生成页面'
                          : primaryFile}
                    </strong>
                    <small>
                      {primaryFile}
                      {primaryArtifact ? (
                        <>
                          {' '}
                          <span>·</span> {(primaryArtifact.bytes / 1024).toFixed(1)} KB
                        </>
                      ) : null}
                    </small>
                  </span>
                  <ArrowUpRight size={18} />
                </button>
                <div className="attachment-row">
                  {deliveredNames
                    .filter((name) => name !== primaryFile)
                    .map((name) => (
                      <button type="button" key={name} onClick={() => onArtifact(name)}>
                        {name.endsWith('.json') ? <FileJson2 size={15} /> : <FileText size={15} />}
                        {fileLabels[name] ?? name}
                        <ArrowUpRight size={12} />
                      </button>
                    ))}
                </div>
                {record.summary && deliveredNames.includes('report.md') ? (
                  <button
                    type="button"
                    className="check-summary"
                    onClick={() => onArtifact('report.md')}
                  >
                    <Check size={14} />
                    {record.summary.pass} 项检查通过
                    {record.summary.warn ? (
                      <>
                        <span className="check-separator">·</span>
                        <span className="warning-text">{record.summary.warn} 项待确认</span>
                      </>
                    ) : null}
                    {record.summary.fail ? (
                      <>
                        <span className="check-separator">·</span>
                        <span className="failure-text">{record.summary.fail} 项未通过</span>
                      </>
                    ) : null}
                    <ChevronRight size={13} />
                  </button>
                ) : null}
                <p className="closing-text">
                  {demo
                    ? '你可以在右侧预览页面，也可以告诉我哪里还想再打磨。'
                    : '打开预览看看吧。需要调整时，直接在下面告诉我。'}
                </p>
              </>
            ) : record.status === 'failed' || record.status === 'cancelled' ? (
              <button type="button" className="secondary-button" onClick={onRetry}>
                <RotateCcw size={15} />
                编辑后重试
              </button>
            ) : null}
            {!busy ? (
              <div className="message-actions">
                <button
                  type="button"
                  className="icon-button"
                  title={copied ? '已复制' : '复制结果摘要'}
                  aria-label="复制结果摘要"
                  onClick={copy}
                >
                  {copied ? <Check size={15} /> : <Copy size={15} />}
                </button>
                <button
                  type="button"
                  className="icon-button"
                  title="将需求填回输入框"
                  aria-label="重新编辑需求"
                  onClick={onRetry}
                >
                  <RotateCcw size={15} />
                </button>
                <span>{duration(record.durationMs)}</span>
              </div>
            ) : null}
            {copyError ? (
              <p className="form-error" role="alert">
                {copyError}
              </p>
            ) : null}
          </article>
        </div>
      </div>
      {!following && busy ? (
        <button
          type="button"
          className="jump-latest secondary-button"
          onClick={() => setFollowing(true)}
        >
          <ArrowDown size={14} />
          回到最新进度
        </button>
      ) : null}
    </div>
  );
}
