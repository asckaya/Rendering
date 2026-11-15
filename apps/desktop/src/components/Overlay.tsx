import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Command,
  FolderPlus,
  GitBranch,
  Search,
  Settings2,
  SquarePen,
  UsersRound,
  X,
} from 'lucide-react';
import {
  type DialogHTMLAttributes,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from 'react';
import type { Metadata, RunRecord } from '../types';
import type { DemoExpertsState } from '../useDemoExperts';
import type { SettingsState } from '../useSettings';
import { ExpertTeamContents } from './ExpertTeamContents';

export type OverlayName = 'experts' | 'workflow' | 'settings' | 'commands' | 'project' | 'task';
export type Theme = 'dark' | 'light' | 'system';

/** `closedby` is not in React's typings yet but can be passed through as an attribute. */
const lightDismiss = { closedby: 'any' } as unknown as DialogHTMLAttributes<HTMLDialogElement>;

export function Modal({
  title,
  children,
  className = '',
  onClose,
  initialFocus,
}: {
  title: string;
  children: ReactNode;
  className?: string;
  onClose: () => void;
  initialFocus?: RefObject<HTMLElement | null>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    (initialFocus?.current ?? heading.current)?.focus();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={`modal ${className}`}
      aria-label={title}
      {...lightDismiss}
      onCancel={onClose}
    >
      <div className="modal-surface">
        <div className="modal-header">
          <h2 ref={heading} tabIndex={-1}>
            {title}
          </h2>
          <button type="button" className="icon-button" onClick={onClose} aria-label="关闭窗口">
            <X size={18} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

interface CatalogProps {
  data: Metadata | null;
  loading: boolean;
  error: string;
  demo: boolean;
  onRefresh: () => void;
  onClose: () => void;
}
function CatalogState({
  loading,
  error,
  onRefresh,
}: Pick<CatalogProps, 'loading' | 'error' | 'onRefresh'>) {
  return (
    <div className="pane-state">
      {loading ? (
        <>
          <span className="loading-spinner" />
          正在读取配置…
        </>
      ) : (
        <>
          <p>{error || '配置暂时无法读取，请重新打开客户端。'}</p>
          <button type="button" className="secondary-button" onClick={onRefresh}>
            重新读取
          </button>
        </>
      )}
    </div>
  );
}
export function ExpertsOverlay({
  data,
  loading,
  error,
  demo,
  onRefresh,
  onClose,
  state,
  demoState,
  onSaved,
  onLibrary,
}: CatalogProps & {
  state: SettingsState;
  demoState: DemoExpertsState;
  onSaved: () => void;
  onLibrary: () => void;
}) {
  return (
    <Modal title="专家团队" className="experts-modal" onClose={onClose}>
      {loading || error || !data ? (
        <CatalogState loading={loading} error={error} onRefresh={onRefresh} />
      ) : (
        <ExpertTeamContents
          data={data}
          state={state}
          demo={demo}
          demoState={demoState}
          onSaved={onSaved}
          onLibrary={onLibrary}
        />
      )}
    </Modal>
  );
}

export function WorkflowOverlay({ data, loading, error, demo, onRefresh, onClose }: CatalogProps) {
  const [selected, setSelected] = useState('');
  const workflow = data?.workflows.find((item) => item.id === (selected || data.workflows[0]?.id));
  return (
    <Modal title="协作流程" className="workflow-modal" onClose={onClose}>
      <p className="modal-description">
        查看团队的配置与分工。实际执行进度显示在对话中。
        {demo ? <span className="tiny-label">示例配置</span> : null}
      </p>
      {loading || error || !data ? (
        <CatalogState loading={loading} error={error} onRefresh={onRefresh} />
      ) : (
        <>
          <div className="catalog-tabs">
            {data.workflows.map((item) => (
              <button
                type="button"
                key={item.id}
                className={item.id === workflow?.id ? 'active' : ''}
                onClick={() => setSelected(item.id)}
              >
                {item.title}
              </button>
            ))}
          </div>
          {workflow ? (
            <>
              <p className="workflow-description">{workflow.description}</p>
              <ol className="workflow-timeline">
                {workflow.steps.map((step) => (
                  <li key={step.id} className={!step.enabled ? 'disabled-step' : ''}>
                    <span className="workflow-step-dot" />
                    <div>
                      <strong>{step.title}</strong>
                      <p>
                        {step.roles?.join(' · ') ?? step.role ?? step.kind}
                        {!step.enabled ? ' · 已停用' : ''}
                      </p>
                    </div>
                    <code>{step.id}</code>
                  </li>
                ))}
              </ol>
              <div className="modal-footer">
                <span>
                  {workflow.target} · {workflow.theme}
                </span>
                <span className="muted">
                  {workflow.steps.filter((step) => step.enabled).length} 个启用步骤
                </span>
              </div>
            </>
          ) : (
            <div className="pane-state">尚未配置协作流程。</div>
          )}
        </>
      )}
    </Modal>
  );
}

export function ProjectOverlay({
  onCreate,
  onClose,
  projects,
}: {
  onCreate: (name: string) => void;
  onClose: () => void;
  projects: string[];
}) {
  const [name, setName] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const project = name
    .trim()
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Number}_-]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const error =
    name.trim() && !project
      ? '名称需要包含文字或数字。'
      : projects.includes(project)
        ? '已有同名项目，请换一个名称。'
        : '';
  return (
    <Modal title="新建项目" className="project-modal" onClose={onClose} initialFocus={input}>
      <form
        className="project-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (project && !error) onCreate(project);
        }}
      >
        <span className="project-create-icon">
          <FolderPlus size={27} strokeWidth={1.5} />
        </span>
        <p>给相关的设计一个共同的地方。</p>
        <label htmlFor="project-name">项目名称</label>
        <input
          ref={input}
          required
          id="project-name"
          maxLength={48}
          value={name}
          placeholder="例如：品牌官网"
          onChange={(event) => setName(event.target.value)}
          aria-describedby={error ? 'project-error' : undefined}
        />
        {error ? (
          <p className="form-error" id="project-error" role="alert">
            {error}
          </p>
        ) : null}
        <p className="input-hint">开始设计后，运行与产物会归入这个项目。</p>
        <button type="submit" className="primary-button" disabled={!project || !!error}>
          创建项目
          <ArrowUpRight size={15} />
        </button>
      </form>
    </Modal>
  );
}

export function CommandsOverlay({
  runs,
  onSelect,
  onAction,
  onClose,
  hasMore,
  onLoadMore,
}: {
  runs: RunRecord[];
  onSelect: (id: string) => void;
  onAction: (name: 'new' | 'experts' | 'workflow' | 'settings') => void;
  onClose: () => void;
  hasMore: boolean;
  onLoadMore: () => void;
}) {
  const searchInput = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const actions = [
    { id: 'new', label: '新建设计', hint: '⌘ N', icon: SquarePen },
    { id: 'experts', label: '查看专家团队', hint: '', icon: UsersRound },
    { id: 'workflow', label: '查看工作流', hint: '', icon: GitBranch },
    { id: 'settings', label: '打开设置', hint: '⌘ ,', icon: Settings2 },
  ] as const;
  const choices = [
    ...actions
      .filter((item) => item.label.includes(query))
      .map((item) => ({
        id: item.id,
        label: item.label,
        icon: item.icon,
        hint: item.hint,
        run: false,
      })),
    ...runs
      .filter((run) => `${run.input}${run.project}`.toLowerCase().includes(query.toLowerCase()))
      .map((run) => ({
        id: run.id,
        label: run.id === 'demo-airline' ? '东方航空 · 官网首页' : run.input,
        icon: Command,
        hint: run.project,
        run: true,
      })),
  ];
  const activate = (item: (typeof choices)[number]) => {
    if (item.run) {
      onSelect(item.id);
      onClose();
    } else onAction(item.id as 'new' | 'experts' | 'workflow' | 'settings');
  };
  return (
    <Modal
      title="搜索与命令"
      className="commands-modal"
      onClose={onClose}
      initialFocus={searchInput}
    >
      <div className="command-input">
        <Search size={20} />
        <input
          ref={searchInput}
          aria-label="搜索任务或输入命令"
          placeholder="搜索任务，或输入命令…"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setIndex(0);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setIndex((index + 1) % Math.max(choices.length, 1));
            }
            if (event.key === 'ArrowUp') {
              event.preventDefault();
              setIndex((index - 1 + choices.length) % Math.max(choices.length, 1));
            }
            if (event.key === 'Enter' && choices[index]) {
              event.preventDefault();
              activate(choices[index]);
            }
          }}
        />
        <kbd>esc</kbd>
      </div>
      <div className="command-results">
        {choices.length ? (
          choices.map((item, position) => (
            <button
              type="button"
              className={position === index ? 'selected' : ''}
              key={item.id}
              onMouseEnter={() => setIndex(position)}
              onClick={() => activate(item)}
            >
              <item.icon size={17} />
              <span className="command-result-label">{item.label}</span>
              <small>{item.hint}</small>
            </button>
          ))
        ) : (
          <p className="command-empty">没有找到“{query}”，换个关键词试试。</p>
        )}
      </div>
      <footer className="command-footer">
        {hasMore ? (
          <button type="button" className="text-button" onClick={onLoadMore}>
            载入更早的任务
          </button>
        ) : null}
        <span>
          <ArrowUp size={11} />
          <ArrowDown size={11} />
          选择
        </span>
        <span>↵ 打开</span>
        <span>esc 关闭</span>
      </footer>
    </Modal>
  );
}
