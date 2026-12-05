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
import { useTranslation } from 'react-i18next';
import { cn } from '../lib/utils';
import type { Metadata, RunRecord } from '../types';
import type { DemoExpertsState } from '../useDemoExperts';
import type { SettingsState } from '../useSettings';
import { ExpertTeamContents } from './ExpertTeamContents';
import { IconButton, Kbd } from './ui';

export type OverlayName = 'experts' | 'workflow' | 'settings' | 'commands' | 'project' | 'task';
export type Theme = 'dark' | 'light' | 'system';

/** `closedby` is not in React's typings yet but can be passed through as an attribute. */
const lightDismiss = { closedby: 'any' } as unknown as DialogHTMLAttributes<HTMLDialogElement>;

/**
 * Native `<dialog>` shell: showModal keeps focus trapping, Esc and the inert background in the
 * platform's hands. The surface itself is Tailwind, so every overlay shares one frame.
 */
export function Modal({
  title,
  children,
  className,
  onClose,
  initialFocus,
  embedded = false,
  description,
}: {
  title: string;
  children: ReactNode;
  className?: string;
  onClose: () => void;
  initialFocus?: RefObject<HTMLElement | null>;
  embedded?: boolean;
  description?: string;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || embedded) return;
    dialog.showModal();
    (initialFocus?.current ?? heading.current)?.focus();
    // Unmounting removes the element from the document and the top layer. Closing it here
    // would fire `close` and clear the state that opened the dialog.
  }, [embedded, initialFocus]);
  if (embedded)
    return (
      <section className="scene-enter flex min-h-0 flex-1 flex-col bg-canvas">
        <header className="shrink-0 px-8 pb-6 pt-8 max-[680px]:px-5 max-[680px]:py-5">
          <p className="mb-2 text-micro font-medium tracking-[0.16em] text-accent">
            RENDERING / STUDIO
          </p>
          <h2 className="text-title font-semibold tracking-tight">{title}</h2>
          {description ? (
            <p className="mt-2 max-w-[640px] text-body text-muted">{description}</p>
          ) : null}
        </header>
        <div className="flex min-h-0 flex-1 flex-col border-t border-hairline">{children}</div>
      </section>
    );
  return (
    <dialog
      ref={ref}
      className={cn(
        'm-auto w-[min(920px,calc(100vw-40px))] max-h-[min(720px,calc(100vh-40px))] overflow-hidden rounded-2xl border border-hairline-strong bg-canvas p-0 text-foreground',
        'shadow-[var(--overlay-shadow)] backdrop:bg-backdrop',
        className,
      )}
      aria-label={title}
      {...lightDismiss}
      onCancel={onClose}
      onClose={onClose}
    >
      <div className="flex max-h-[inherit] flex-col">
        <header className="flex min-h-16 shrink-0 items-center justify-between gap-3 border-b border-hairline px-6 py-4">
          <h2
            ref={heading}
            tabIndex={-1}
            className="text-section font-semibold tracking-tight outline-none"
          >
            {title}
          </h2>
          <IconButton aria-label={t('overlay.close')} title={t('overlay.close')} onPress={onClose}>
            <X size={16} />
          </IconButton>
        </header>
        {children}
      </div>
    </dialog>
  );
}

interface CatalogProps {
  embedded?: boolean;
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
  const { t } = useTranslation();
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-8 py-16 text-center text-caption text-muted">
      {loading ? (
        <>
          <span className="size-4 animate-spin rounded-full border-[1.5px] border-border border-t-muted" />
          {t('overlay.catalog.loading')}
        </>
      ) : (
        <>
          <p>{error || t('overlay.catalog.error')}</p>
          <button
            type="button"
            className="h-8 rounded-lg bg-default px-3 text-caption font-medium text-default-foreground transition-colors hover:bg-default-hover"
            onClick={onRefresh}
          >
            {t('overlay.catalog.retry')}
          </button>
        </>
      )}
    </div>
  );
}

export function ExpertsOverlay({
  embedded,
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
  const { t } = useTranslation();
  return (
    <Modal
      title={t('overlay.experts.title')}
      description={t('studio.expertsDescription')}
      embedded={embedded}
      className="h-[min(720px,calc(100dvh-40px))] [&>div]:h-full"
      onClose={onClose}
    >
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

export function WorkflowOverlay({
  data,
  loading,
  error,
  demo,
  onRefresh,
  onClose,
  embedded,
}: CatalogProps) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState('');
  const workflow = data?.workflows.find((item) => item.id === (selected || data.workflows[0]?.id));
  return (
    <Modal
      title={t('overlay.workflow.title')}
      description={t('overlay.workflow.description')}
      embedded={embedded}
      className="h-[min(720px,calc(100dvh-40px))] [&>div]:h-full"
      onClose={onClose}
    >
      {loading || error || !data ? (
        <CatalogState loading={loading} error={error} onRefresh={onRefresh} />
      ) : (
        <div className="@container grid min-h-0 flex-1 grid-cols-[240px_minmax(0,1fr)] max-[760px]:grid-cols-1 max-[760px]:grid-rows-[auto_minmax(0,1fr)]">
          <nav
            aria-label={t('overlay.workflow.title')}
            className="flex min-h-0 flex-col gap-2 overflow-y-auto border-r border-hairline bg-background-secondary p-4 max-[760px]:flex-row max-[760px]:overflow-x-auto max-[760px]:border-b max-[760px]:border-r-0"
          >
            {data.workflows.map((item) => (
              <button
                type="button"
                key={item.id}
                onClick={() => setSelected(item.id)}
                aria-current={item.id === workflow?.id ? 'true' : undefined}
                className={cn(
                  'flex shrink-0 items-center gap-3 rounded-xl border p-3 text-left transition-colors',
                  item.id === workflow?.id
                    ? 'border-accent/25 bg-surface shadow-card'
                    : 'border-transparent hover:bg-default',
                )}
              >
                <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent">
                  <GitBranch size={17} />
                </span>
                <span className="min-w-0">
                  <span className="block text-label font-medium">{item.title}</span>
                  <span className="mt-1 block text-micro text-muted">
                    {t('overlay.workflow.steps', {
                      count: item.steps.filter((step) => step.enabled).length,
                    })}
                  </span>
                </span>
              </button>
            ))}
          </nav>
          <div className="min-h-0 overflow-y-auto">
            {workflow ? (
              <div className="mx-auto w-full max-w-[820px] px-8 py-7 max-[680px]:px-5">
                <div className="mb-7 flex items-start justify-between gap-4 border-b border-hairline pb-6">
                  <div>
                    <h3 className="text-section font-semibold">{workflow.title}</h3>
                    <p className="mt-2 text-body text-muted">{workflow.description}</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <span className="rounded-md border border-hairline-strong px-2 py-1 text-micro text-muted">
                        {t('overlay.workflow.stages', {
                          count: workflow.steps.filter((step) => step.enabled).length,
                        })}
                      </span>
                      {demo ? (
                        <span className="rounded-md bg-accent-soft px-2 py-1 text-micro text-accent">
                          {t('overlay.workflow.demoConfig')}
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-surface-secondary text-muted">
                    <GitBranch size={21} />
                  </span>
                </div>
                <ol className="flex flex-col gap-3">
                  {workflow.steps.map((step, index) => {
                    const roles = step.role ? [step.role] : [];
                    return (
                      <li
                        key={step.id}
                        className={cn(
                          'relative flex items-start gap-4',
                          !step.enabled && 'opacity-60',
                        )}
                      >
                        {index < workflow.steps.length - 1 ? (
                          <span
                            aria-hidden="true"
                            className="absolute bottom-0 left-4 top-9 w-px translate-y-3 bg-hairline-strong"
                          />
                        ) : null}
                        <span className="relative mt-3 grid size-8 shrink-0 place-items-center rounded-full border border-hairline-strong bg-canvas font-mono text-micro tabular-nums text-muted">
                          {String(index + 1).padStart(2, '0')}
                        </span>
                        <div className="min-w-0 flex-1 rounded-xl border border-hairline-strong bg-surface px-4 py-3.5">
                          <h4 className="text-label font-medium">{step.title}</h4>
                          {roles.length ? (
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {roles.map((role) => (
                                <span
                                  key={role}
                                  className="inline-flex items-center gap-1.5 rounded-md bg-surface-secondary px-2 py-1 text-micro text-muted"
                                >
                                  <UsersRound size={12} />
                                  {data.experts.find((expert) => expert.id === role)?.title ?? role}
                                </span>
                              ))}
                            </div>
                          ) : null}
                          {!step.enabled ? (
                            <p className="mt-1 text-micro text-muted">
                              {t('overlay.workflow.disabled')}
                            </p>
                          ) : null}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </div>
            ) : (
              <p className="px-8 py-16 text-center text-body text-muted">
                {t('overlay.workflow.empty')}
              </p>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}

export function ProjectOverlay({
  onCreate,
  onClose,
  projects,
}: {
  onCreate: (name: string) => Promise<void>;
  onClose: () => void;
  projects: string[];
}) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const project = name
    .trim()
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Number}_-]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const error =
    name.trim() && !project
      ? t('overlay.project.nameError')
      : projects.includes(project)
        ? t('overlay.project.exists')
        : '';
  async function submit() {
    if (!project || error || busy) return;
    setBusy(true);
    setSubmitError('');
    try {
      await onCreate(project);
    } catch (reason) {
      setSubmitError(reason instanceof Error ? reason.message : String(reason));
      setBusy(false);
    }
  }
  return (
    <Modal
      title={t('overlay.project.title')}
      className="w-[min(420px,calc(100vw-40px))]"
      onClose={onClose}
      initialFocus={input}
    >
      <form
        className="px-5 pb-5 pt-6"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <span className="grid size-10 place-items-center rounded-xl border border-hairline bg-surface-secondary text-muted">
          <FolderPlus size={19} strokeWidth={1.6} />
        </span>
        <p className="mt-3.5 text-body leading-relaxed text-foreground">
          {t('overlay.project.description')}
        </p>
        <label
          htmlFor="project-name"
          className="mt-5 block text-caption font-medium text-foreground"
        >
          {t('overlay.project.name')}
        </label>
        <input
          ref={input}
          required
          id="project-name"
          maxLength={40}
          value={name}
          placeholder={t('overlay.project.placeholder')}
          onChange={(event) => setName(event.target.value)}
          aria-describedby={error ? 'project-error' : undefined}
          className="mt-1.5 h-10 w-full rounded-lg border border-field-border bg-field-background px-3 text-label text-foreground placeholder:text-field-placeholder focus:border-field-border-focus focus:outline-none focus-visible:ring-[3px] focus-visible:ring-focus/12"
        />
        {error || submitError ? (
          <p className="mt-1.5 text-caption text-danger" id="project-error" role="alert">
            {error || submitError}
          </p>
        ) : null}
        <p className="mt-1.5 text-micro leading-relaxed text-muted">{t('overlay.project.hint')}</p>
        <div className="mt-5 flex justify-end">
          <button
            type="submit"
            disabled={!project || !!error || busy}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-foreground px-3.5 text-label font-medium text-background transition-opacity hover:opacity-88 disabled:opacity-40"
          >
            {t('overlay.project.create')}
            <ArrowUpRight size={14} />
          </button>
        </div>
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
  const { t } = useTranslation();
  const searchInput = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const actions = [
    { id: 'new', label: t('overlay.commands.new'), hint: '⌘N', icon: SquarePen },
    { id: 'experts', label: t('overlay.commands.experts'), hint: '', icon: UsersRound },
    { id: 'workflow', label: t('overlay.commands.workflow'), hint: '', icon: GitBranch },
    { id: 'settings', label: t('overlay.commands.settings'), hint: '⌘,', icon: Settings2 },
  ] as const;
  const choices = [
    ...actions
      .filter(
        (item) =>
          !query ||
          item.label.toLowerCase().includes(query.toLowerCase()) ||
          item.id.includes(query.toLowerCase()),
      )
      .map((item) => ({
        id: item.id,
        label: item.label,
        icon: item.icon,
        hint: item.hint,
        run: false,
      })),
    ...runs
      .filter((run) =>
        `${run.threadTitle ?? ''}${run.input}${run.project}`
          .toLowerCase()
          .includes(query.toLowerCase()),
      )
      .map((run) => ({
        id: run.id,
        label: run.threadTitle ?? (run.id === 'demo-airline' ? t('nav.demoAirline') : run.input),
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
      title={t('overlay.commands.title')}
      className="w-[min(600px,calc(100vw-40px))]"
      onClose={onClose}
      initialFocus={searchInput}
    >
      <div className="flex items-center gap-3 border-b border-hairline px-4">
        <Search size={17} className="shrink-0 text-muted" />
        <input
          ref={searchInput}
          aria-label={t('overlay.commands.ariaLabel')}
          placeholder={t('overlay.commands.placeholder')}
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
          className="h-12 min-w-0 flex-1 bg-transparent text-body text-foreground placeholder:text-field-placeholder focus:outline-none"
        />
        <Kbd className="shrink-0">esc</Kbd>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {choices.length ? (
          choices.map((item, position) => (
            <button
              type="button"
              className={cn(
                'flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-caption',
                position === index
                  ? 'bg-default text-foreground'
                  : 'text-muted hover:bg-default/60',
              )}
              key={item.id}
              onMouseEnter={() => setIndex(position)}
              onClick={() => activate(item)}
            >
              <item.icon size={15} strokeWidth={1.7} className="shrink-0 opacity-80" />
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
              <small className="shrink-0 text-micro text-muted/80">{item.hint}</small>
            </button>
          ))
        ) : (
          <p className="px-3 py-6 text-center text-caption text-muted">
            {t('overlay.commands.noResults', { query })}
          </p>
        )}
      </div>
      <footer className="flex items-center gap-3 border-t border-hairline px-4 py-2 text-micro text-muted">
        {hasMore ? (
          <button
            type="button"
            className="mr-auto rounded-md px-1.5 py-0.5 transition-colors hover:bg-default hover:text-foreground"
            onClick={onLoadMore}
          >
            {t('overlay.commands.loadMore')}
          </button>
        ) : (
          <span className="mr-auto" />
        )}
        <span className="flex items-center gap-1">
          <ArrowUp size={11} />
          <ArrowDown size={11} />
          {t('overlay.commands.select')}
        </span>
        <span className="flex items-center gap-1">
          <Kbd>↵</Kbd>
          {t('overlay.commands.open')}
        </span>
        <span className="flex items-center gap-1">
          <Kbd>esc</Kbd>
          {t('overlay.commands.close')}
        </span>
      </footer>
    </Modal>
  );
}
