import type { ElementFeedback } from '@rendering/backend/contracts';
import {
  ArrowUpRight,
  BookOpen,
  ChevronRight,
  Palette,
  PanelLeft,
  PanelRightClose,
  PanelRightOpen,
  Search,
} from 'lucide-react';
import {
  type CSSProperties,
  lazy,
  Suspense,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { ArtifactPane } from './components/ArtifactPane';
import { Composer, ErrorBanner } from './components/Composer';
import { Conversation } from './components/Conversation';
import { ConfirmDeleteDialog, RenameDialog } from './components/EntityDialogs';
import {
  CommandsOverlay,
  ExpertsOverlay,
  type OverlayName,
  ProjectOverlay,
  type Theme,
  WorkflowOverlay,
} from './components/Overlay';

/* Panel-sized screens are their own chunks: the shell pays for them only when opened. */
const SettingsPanel = lazy(() =>
  import('./components/SettingsPanel').then((module) => ({ default: module.SettingsPanel })),
);

import { Sidebar } from './components/Sidebar';
import { SkillAssistantDialog } from './components/SkillAssistantDialog';

const SkillLibraryPanel = lazy(() =>
  import('./components/SkillLibraryPanel').then((module) => ({
    default: module.SkillLibraryPanel,
  })),
);

import { StudioHome } from './components/StudioHome';
import { TaskOptionsPanel, type TaskSection } from './components/TaskOptionsPanel';
import { IconButton, Segmented } from './components/ui';
import { demoMetadata, demoRun } from './demo';
import { cn } from './lib/utils';
import type { ProjectInfo, RunRecord } from './types';
import { useArtifacts } from './useArtifacts';
import { useDemoExperts } from './useDemoExperts';
import { useCompactNavigation } from './useLayout';
import { useMetadata } from './useMetadata';
import { useRendering } from './useRendering';
import { useSettings } from './useSettings';
import { useSkillAssistant } from './useSkillAssistant';
import { type ModalName, useSurface } from './useSurface';
import { useTaskDraft } from './useTaskDraft';

function readPreference<T>(key: string, fallback: T): T {
  try {
    const value = localStorage.getItem(`rendering.v1.${key}`);
    return value ? (JSON.parse(value) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function App() {
  const { t } = useTranslation();
  const rendering = useRendering();
  const [project, setProject] = useState('default');
  const settings = useSettings(rendering.connected);
  const demoExperts = useDemoExperts();
  const taskDraft = useTaskDraft(
    `${rendering.selectedId ?? 'new'}:${project}`,
    rendering.view?.conversation?.task,
  );
  const draft = taskDraft.text;
  const setDraft = taskDraft.setText;
  const [taskSection, setTaskSection] = useState<TaskSection>('design');
  const [localProjects, setLocalProjects] = useState<string[]>(() =>
    readPreference('projects', []),
  );
  const [actionError, setActionError] = useState('');
  const [renameTarget, setRenameTarget] = useState<
    { kind: 'project'; project: ProjectInfo } | { kind: 'thread'; run: RunRecord } | null
  >(null);
  const [deleteTarget, setDeleteTarget] = useState<
    { kind: 'project'; project: ProjectInfo } | { kind: 'thread'; run: RunRecord } | null
  >(null);
  const [demo, setDemo] = useState(() => new URLSearchParams(location.search).get('demo') === '1');
  const [demoFeedback, setDemoFeedback] = useState<ElementFeedback[]>([]);
  const realProject = useRef(project);
  const [collapsed, setCollapsed] = useState(() => readPreference('collapsed', false));
  const compactNavigation = useCompactNavigation();
  const [navigationDrawer, setNavigationDrawer] = useState(false);
  const navigationTrigger = useRef<HTMLButtonElement>(null);
  const navigationVisible = compactNavigation ? navigationDrawer : !collapsed;
  function toggleNavigation() {
    if (compactNavigation) setNavigationDrawer((value) => !value);
    else setCollapsed((value) => !value);
  }
  const [preview, setPreview] = useState(
    () => new URLSearchParams(location.search).get('demo') === '1',
  );
  const [activeArtifact, setActiveArtifact] = useState('');
  const surface = useSurface();
  const page = surface.page === 'run' ? null : surface.page;
  const [theme, setTheme] = useState<Theme>(() => readPreference('theme', 'dark'));
  const [tech, setTech] = useState(() => readPreference('tech', false));
  const [previewWidth, setPreviewWidth] = useState(() => readPreference('preview-width', 0));
  const workspace = useRef<HTMLDivElement>(null);
  const [dockHeight, setDockHeight] = useState(0);
  const dockObserver = useRef<ResizeObserver | null>(null);
  // The input dock floats over the conversation: only the input card covers content, which keeps scrolling to the window edge.
  // Its height is measured from the real element so the conversation's bottom inset follows chips, attachments and feedback rows.
  const dock = (element: HTMLDivElement | null) => {
    dockObserver.current?.disconnect();
    dockObserver.current = null;
    if (!element) return;
    dockObserver.current = new ResizeObserver(([entry]) =>
      setDockHeight(
        Math.ceil(
          entry.borderBoxSize?.[0]?.blockSize ?? (element.getBoundingClientRect().height || 0),
        ),
      ),
    );
    dockObserver.current.observe(element);
  };
  const view = rendering.view;
  const artifacts = useArtifacts(view, rendering.connected);
  const catalog = useMetadata(rendering.connected);
  const skillAssistant = useSkillAssistant(() => {
    void catalog.refresh();
    void settings.refresh();
  });
  const runs = demo ? rendering.demoRuns : rendering.runs;
  const projectNames = Array.from(
    new Set([
      ...runs.map((run) => run.project),
      ...rendering.projects.map((project) => project.slug),
      ...(rendering.connected ? [] : localProjects),
    ]),
  );
  const projects: ProjectInfo[] = (() => {
    const known = new Map(rendering.projects.map((project) => [project.slug, project]));
    for (const slug of projectNames) {
      if (!known.has(slug))
        known.set(slug, {
          slug,
          name: slug,
          pinned: false,
          updatedAt: '',
          runs: runs.filter((run) => run.project === slug).length,
        });
    }
    return [...known.values()].sort(
      (a, b) =>
        Number(b.pinned) - Number(a.pinned) ||
        b.updatedAt.localeCompare(a.updatedAt) ||
        a.name.localeCompare(b.name),
    );
  })();
  const viewProjectName = projects.find((project) => project.slug === view?.record.project)?.name;
  const reportActionError = (reason: unknown) =>
    setActionError(reason instanceof Error ? reason.message : String(reason));
  const home = rendering.selectedId === null;
  const modalOpen = surface.modals.length > 0;
  const catalogProps = {
    data: demo ? demoMetadata : catalog.data,
    loading: !demo && catalog.loading,
    error: demo ? '' : catalog.error || (!rendering.connected ? rendering.connectionError : ''),
    demo,
    onRefresh: () => {
      void rendering.refresh();
      void catalog.refresh();
    },
    onClose: () => surface.closeModals(),
  };

  useEffect(() => {
    const match = matchMedia('(prefers-color-scheme: dark)');
    const update = () => {
      const scheme = theme === 'system' ? (match.matches ? 'dark' : 'light') : theme;
      document.documentElement.dataset.theme = scheme;
      document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute('content', scheme === 'dark' ? '#151518' : '#ffffff');
    };
    update();
    match.addEventListener('change', update);
    localStorage.setItem('rendering.v1.theme', JSON.stringify(theme));
    return () => match.removeEventListener('change', update);
  }, [theme]);
  useEffect(() => {
    localStorage.setItem('rendering.v1.projects', JSON.stringify(localProjects));
  }, [localProjects]);
  useEffect(() => {
    localStorage.setItem('rendering.v1.collapsed', JSON.stringify(collapsed));
  }, [collapsed]);
  useEffect(() => {
    localStorage.setItem('rendering.v1.tech', JSON.stringify(tech));
  }, [tech]);
  useEffect(() => {
    localStorage.setItem('rendering.v1.preview-width', JSON.stringify(previewWidth));
  }, [previewWidth]);
  useEffect(() => {
    if (!compactNavigation || !navigationDrawer) return;
    document.getElementById('navigation-close')?.focus();
    return () => navigationTrigger.current?.focus();
  }, [compactNavigation, navigationDrawer]);
  const onShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === 'Escape' && navigationDrawer && !modalOpen) {
      event.preventDefault();
      setNavigationDrawer(false);
      return;
    }
    if (!(event.metaKey || event.ctrlKey)) return;
    // The library owns its own search field: global shortcuts would steal typed keys.
    if (surface.modals.includes('library')) return;
    if (event.key.toLowerCase() === 'k' || (event.shiftKey && event.key.toLowerCase() === 'p')) {
      event.preventDefault();
      surface.toggleModal('commands');
    } else if (event.key.toLowerCase() === 'b') {
      event.preventDefault();
      toggleNavigation();
    } else if (event.key.toLowerCase() === 'n') {
      event.preventDefault();
      select(null);
      setPreview(false);
      surface.closeModals();
    } else if (event.key === ',') {
      event.preventDefault();
      surface.openModal('settings');
    } else if (event.key === '.') {
      event.preventDefault();
      rendering.stop();
    }
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onShortcut(event);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  function select(id: string | null) {
    surface.showRun();
    if (id !== rendering.selectedId) setDemoFeedback([]);
    setActiveArtifact('');
    if (!id) taskDraft.newTask(project);
    setNavigationDrawer(false);
    void rendering.select(id);
    if (!id || id === 'demo-question') setPreview(false);
    if (id) {
      const run = runs.find((item) => item.id === id);
      if (run) setProject(run.project);
    }
  }
  function navigate(name: OverlayName) {
    setNavigationDrawer(false);
    if (name === 'experts' || name === 'workflow') surface.showPage(name);
    else surface.openModal(name);
  }
  function showDemo() {
    if (!demo) realProject.current = project;
    setDemo(true);
    select(demoRun.record.id);
    setProject(demoRun.record.project);
    setActiveArtifact('');
    setPreview(true);
  }
  async function send() {
    if (
      (!draft.trim() && !feedback.length && !taskDraft.options.attachmentIds?.length) ||
      rendering.busyId ||
      demo ||
      skillAssistant.busy
    )
      return;
    const input =
      draft.trim() ||
      (taskDraft.options.attachmentIds?.length
        ? t('composer.attachmentDefaultPrompt')
        : t('composer.defaultFeedbackPrompt'));
    if (rendering.connected && (await skillAssistant.intercept(input, () => sendPage(input, true))))
      return;
    sendPage(input);
  }
  function sendPage(input: string, pageOnly = false) {
    if (!rendering.connected) {
      void rendering.send(input, project);
      return;
    }
    setPreview(false);
    void rendering.send(
      input,
      project,
      {
        pending: (clientId) => taskDraft.pending(clientId, project),
        accepted: (id, clientId) => taskDraft.accepted(id, clientId, project, input),
        rejected: (clientId) => taskDraft.rejected(clientId, project),
      },
      {
        ...taskDraft.options,
        ...(pageOnly
          ? {
              instructions: [
                ...(taskDraft.options.instructions ?? []),
                '用户已确认本次仅处理当前页面，不更新长期 Skill 或全局规范。',
              ],
            }
          : {}),
        ...(rendering.view && rendering.view.record.project === project && !demo
          ? { conversation: 'continue', parentRunId: rendering.view.record.id }
          : { conversation: 'new' }),
      },
    );
  }
  function exitDemo() {
    setDemo(false);
    setDemoFeedback([]);
    setProject(realProject.current);
    taskDraft.newTask(realProject.current);
    void rendering.select(null);
    setPreview(false);
    setNavigationDrawer(false);
  }
  function taskOptions(section: TaskSection) {
    setTaskSection(section);
    surface.openModal('task');
  }
  function artifact(name: string) {
    setActiveArtifact(name);
    setPreview(true);
  }
  const feedback = demo ? demoFeedback : (taskDraft.options.feedback ?? []);
  function addFeedback(item: ElementFeedback) {
    if (feedback.length >= 10) return false;
    const next = [...feedback, item];
    if (demo) setDemoFeedback(next);
    else taskDraft.setOptions({ ...taskDraft.options, feedback: next });
    if (workspace.current && workspace.current.getBoundingClientRect().width <= 960)
      setPreview(false);
    requestAnimationFrame(() => document.getElementById('design-input')?.focus());
    return true;
  }
  const taskOptionCount =
    (taskDraft.options.additionalSkills?.length ?? 0) +
    (taskDraft.options.instructions?.length ?? 0);

  const composer = (
    <Composer
      key={`${rendering.selectedId ?? 'new'}:${project}`}
      attachmentIds={taskDraft.options.attachmentIds}
      onAttachmentsChange={(ids) =>
        taskDraft.setOptions({ ...taskDraft.options, attachmentIds: ids })
      }
      value={draft}
      onChange={setDraft}
      onSend={send}
      activity={demo ? 'demo' : skillAssistant.busy ? 'submitting' : rendering.activity}
      onStop={skillAssistant.busy ? skillAssistant.close : rendering.stop}
      project={project}
      projects={projects}
      onProject={setProject}
      onNewProject={() => surface.openModal('project')}
      onWorkflow={() => taskOptions('design')}
      home={home}
      feedback={feedback}
      onRemoveFeedback={(index) => {
        const next = feedback.filter((_, position) => position !== index);
        if (demo) setDemoFeedback(next);
        else taskDraft.setOptions({ ...taskDraft.options, feedback: next });
      }}
      workflowLabel={
        settings.snapshot?.catalog.workflows.find(
          (workflow) =>
            workflow.id === (taskDraft.options.workflow ?? settings.snapshot?.settings.workflow),
        )?.title ?? t('workspace.team')
      }
    >
      <div className="mt-2 flex items-center justify-between gap-2 px-0.5">
        <button
          type="button"
          onClick={() => taskOptions('design')}
          className="inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-caption text-muted transition-colors duration-150 hover:bg-default hover:text-foreground"
        >
          <Palette size={14} strokeWidth={1.7} />
          <span>{t('workspace.designDelivery')}</span>
        </button>
        <button
          type="button"
          onClick={() => taskOptions('skills')}
          className="inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-caption text-muted transition-colors duration-150 hover:bg-default hover:text-foreground"
        >
          <BookOpen size={14} strokeWidth={1.7} />
          <span>{t('workspace.skillsRules')}</span>
          {taskOptionCount > 0 ? (
            <span className="ml-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-accent-soft px-1 text-[0.6875rem] font-medium text-accent-soft-foreground">
              {taskOptionCount}
            </span>
          ) : null}
        </button>
      </div>
    </Composer>
  );

  /** Overlays render in stack order, so the last one opened is also the one on top. */
  function renderModal(modal: ModalName) {
    switch (modal) {
      case 'experts':
        return (
          <ExpertsOverlay
            key={modal}
            {...catalogProps}
            state={settings}
            demoState={demoExperts}
            onSaved={() => void catalog.refresh()}
            onLibrary={() => surface.openModal('library')}
            onClose={() => surface.closeModal('experts')}
          />
        );
      case 'workflow':
        return (
          <WorkflowOverlay
            key={modal}
            {...catalogProps}
            onClose={() => surface.closeModal('workflow')}
          />
        );
      case 'settings':
        return (
          <Suspense fallback={null}>
            <SettingsPanel
              key={modal}
              state={settings}
              theme={theme}
              setTheme={setTheme}
              tech={tech}
              setTech={setTech}
              onSaved={() => {
                void catalog.refresh();
              }}
              onClose={() => surface.closeModal('settings')}
            />
          </Suspense>
        );
      case 'task':
        return (
          <TaskOptionsPanel
            key={modal}
            snapshot={settings.snapshot}
            loading={settings.loading}
            error={settings.error}
            demo={demo}
            options={taskDraft.options}
            onChange={taskDraft.setOptions}
            initialSection={taskSection}
            onRefresh={() => void settings.refresh()}
            onClose={() => surface.closeModal('task')}
            onLibrary={() => surface.openModal('library')}
          />
        );
      case 'project':
        return (
          <ProjectOverlay
            key={modal}
            projects={projectNames}
            onClose={() => surface.closeModal('project')}
            onCreate={async (name) => {
              let slug = name;
              if (rendering.connected && !demo) slug = (await rendering.createProject(name)).slug;
              setLocalProjects((previous) =>
                previous.includes(slug) ? previous : [...previous, slug],
              );
              setProject(slug);
              taskDraft.newTask(slug);
              void rendering.select(null);
              setPreview(false);
              setNavigationDrawer(false);
              surface.closeModal('project');
            }}
          />
        );
      case 'commands':
        return (
          <CommandsOverlay
            key={modal}
            hasMore={!demo && rendering.hasMoreHistory}
            onLoadMore={rendering.loadMoreHistory}
            runs={runs}
            onSelect={select}
            onClose={() => surface.closeModal('commands')}
            onAction={(action) => {
              if (action === 'new') {
                select(null);
                surface.closeModals();
              } else surface.openModal(action);
            }}
          />
        );
      case 'library':
        return (
          <Suspense fallback={null}>
            <SkillLibraryPanel
              key={modal}
              onClose={() => surface.closeModal('library')}
              onChanged={() => {
                void catalog.refresh();
                void settings.refresh();
              }}
            />
          </Suspense>
        );
    }
  }

  return (
    <div
      className={cn(
        'app-shell relative grid h-dvh min-h-[520px] grid-rows-[minmax(0,1fr)] overflow-clip bg-canvas text-foreground',
        navigationVisible ? 'grid-cols-[248px_minmax(0,1fr)]' : 'grid-cols-[minmax(0,1fr)]',
        compactNavigation && 'max-[1199px]:grid-cols-[minmax(0,1fr)]',
      )}
    >
      {compactNavigation && navigationDrawer ? (
        <button
          type="button"
          className="fixed inset-0 z-40 bg-backdrop"
          aria-label={t('nav.collapseSidebar')}
          onClick={() => setNavigationDrawer(false)}
        />
      ) : null}
      <Sidebar
        runs={runs}
        needsInput={rendering.needsInput}
        selectedId={rendering.selectedId}
        projects={projects}
        collapsed={!navigationVisible}
        drawer={compactNavigation}
        demo={demo}
        loading={rendering.initialLoading}
        activePage={surface.page}
        onSelect={select}
        onToggle={toggleNavigation}
        onOverlay={navigate}
        onNewInProject={(name) => {
          setProject(name);
          taskDraft.newTask(name);
          void rendering.select(null);
          setPreview(false);
          setNavigationDrawer(false);
        }}
        onRenameProject={(project) => setRenameTarget({ kind: 'project', project })}
        onDeleteProject={(project) => setDeleteTarget({ kind: 'project', project })}
        onPinProject={(project) => {
          if (demo) return;
          void rendering
            .updateProject(project.slug, { pinned: !project.pinned })
            .catch(reportActionError);
        }}
        onRenameThread={(run) => setRenameTarget({ kind: 'thread', run })}
        onDeleteThread={(run) => setDeleteTarget({ kind: 'thread', run })}
        onPinThread={(run) => {
          if (demo) return;
          void rendering
            .updateThread(run.threadId ?? run.id, { pinned: !run.threadPinned })
            .catch(reportActionError);
        }}
        onDemo={showDemo}
        onExitDemo={exitDemo}
        onLibrary={() => {
          surface.showPage('library');
          setNavigationDrawer(false);
        }}
      />
      <main
        className="relative flex min-h-0 min-w-0 flex-col overflow-clip bg-canvas"
        ref={workspace}
        inert={compactNavigation && navigationDrawer}
      >
        <header className="relative z-30 flex h-12 shrink-0 items-center justify-between gap-4 border-b border-hairline bg-canvas pl-5 pr-4">
          <div className="flex min-w-0 items-center gap-1.5">
            {compactNavigation || !navigationVisible ? (
              <IconButton
                ref={navigationTrigger}
                className="mr-1"
                title={t('workspace.expandSidebar')}
                aria-label={t('workspace.expandSidebar')}
                onPress={toggleNavigation}
              >
                <PanelLeft size={17} />
              </IconButton>
            ) : null}
            {!page && !home && view ? (
              <>
                <span className="max-w-[180px] truncate text-caption text-muted">
                  {view.record.project === 'default' &&
                  (viewProjectName === undefined ||
                    viewProjectName === '默认项目' ||
                    viewProjectName === 'default')
                    ? t('nav.defaultProject')
                    : (viewProjectName ?? view.record.project)}
                </span>
                <ChevronRight className="shrink-0 text-muted/60" size={12} />
              </>
            ) : null}
            {page ? (
              <span className="text-label font-medium">
                {t(
                  `nav.${page === 'workflow' ? 'workflows' : page === 'library' ? 'skillLibrary' : 'experts'}`,
                )}
              </span>
            ) : home ? (
              // The home composition owns the single h1; the toolbar echoes it as plain text.
              <span className="min-w-0 truncate text-label font-medium tracking-[-0.01em]">
                {t('nav.newDesign')}
              </span>
            ) : (
              <h1 className="min-w-0 truncate text-label font-medium tracking-[-0.01em]">
                {view?.record.id === 'demo-airline'
                  ? t('nav.demoAirline')
                  : view?.record.id === 'demo-question'
                    ? t('nav.demoQuestion')
                    : view?.record.threadTitle || view?.record.input || t('nav.newDesign')}
              </h1>
            )}
          </div>
          <div className="flex h-9 items-center gap-1">
            <IconButton
              aria-label={t('workspace.searchTasks')}
              title={t('workspace.searchTasks')}
              onPress={() => surface.openModal('commands')}
            >
              <Search size={16} />
            </IconButton>
            {!page && !home && view ? (
              <Segmented
                label={t('workspace.conversation')}
                value={preview ? 'preview' : 'conversation'}
                onChange={(next) => setPreview(next === 'preview')}
                options={[
                  { value: 'conversation', label: t('workspace.conversation') },
                  { value: 'preview', label: t('workspace.preview') },
                ]}
              />
            ) : null}
            {demo && home ? (
              <button
                type="button"
                className="ml-1 inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-caption text-muted transition-colors duration-150 hover:bg-default hover:text-foreground"
                onClick={showDemo}
              >
                {t('workspace.seeExample')}
                <ArrowUpRight size={13} />
              </button>
            ) : !page && !home ? (
              <IconButton
                aria-label={t('workspace.toggleArtifact')}
                title={t('workspace.toggleArtifact')}
                aria-pressed={preview}
                onPress={() => setPreview(!preview)}
              >
                {preview ? <PanelRightClose size={17} /> : <PanelRightOpen size={17} />}
              </IconButton>
            ) : null}
          </div>
        </header>
        {actionError ? (
          <div className="pointer-events-auto absolute inset-x-4 top-14 z-40 mx-auto max-w-[560px]">
            <ErrorBanner message={actionError} onClose={() => setActionError('')} />
          </div>
        ) : null}
        {page === 'experts' ? (
          <ExpertsOverlay
            {...catalogProps}
            embedded
            state={settings}
            demoState={demoExperts}
            onSaved={() => void catalog.refresh()}
            onLibrary={() => surface.openModal('library')}
            onClose={() => surface.showRun()}
          />
        ) : page === 'workflow' ? (
          <WorkflowOverlay {...catalogProps} embedded onClose={() => surface.showRun()} />
        ) : page === 'library' ? (
          <Suspense fallback={null}>
            <SkillLibraryPanel
              embedded
              onClose={() => surface.showRun()}
              onChanged={() => {
                void catalog.refresh();
                void settings.refresh();
              }}
            />
          </Suspense>
        ) : (
          <div className="@container relative flex min-h-0 flex-1 overflow-hidden">
            <div
              className={cn(
                'relative flex min-w-0 flex-1 flex-col',
                preview && view && '@max-[960px]:hidden',
              )}
              style={{ '--composer-dock': `${dockHeight}px` } as CSSProperties}
            >
              {home ? (
                <StudioHome
                  composer={composer}
                  error={
                    rendering.error ? (
                      <ErrorBanner message={rendering.error} onClose={rendering.clearError} />
                    ) : null
                  }
                  onDraft={(text) => {
                    setDraft(text);
                    document.getElementById('design-input')?.focus();
                  }}
                  onDemo={showDemo}
                  onExperts={() => navigate('experts')}
                />
              ) : (
                <>
                  {rendering.loading && !view ? (
                    <PaneState label={t('workspace.opening')} loading />
                  ) : view ? (
                    <Conversation
                      onSelectTurn={select}
                      key={view.record.id}
                      view={view}
                      artifacts={artifacts.files}
                      onArtifact={artifact}
                      onAnswer={(answers) => rendering.answer(view, answers)}
                      onRetry={() => {
                        if (view.record.status === 'failed') {
                          void rendering.resume(view);
                          return;
                        }
                        setDraft(view.record.input);
                        document.getElementById('design-input')?.focus();
                      }}
                      showTech={tech}
                      previewOpen={preview}
                      controllable={rendering.controllable || demo}
                    />
                  ) : (
                    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-8 text-center text-caption text-muted">
                      <p>{t('workspace.openError')}</p>
                      <button
                        type="button"
                        className="inline-flex h-8 items-center rounded-lg bg-default px-3 text-caption font-medium text-default-foreground transition-colors hover:bg-default-hover"
                        onClick={() => select(null)}
                      >
                        {t('workspace.backToNew')}
                      </button>
                    </div>
                  )}
                  <div
                    className="pointer-events-none absolute inset-x-0 bottom-0 z-20 px-5 pb-4"
                    ref={dock}
                  >
                    <div className="pointer-events-auto relative mx-auto w-full max-w-[700px]">
                      {rendering.error ? (
                        <ErrorBanner message={rendering.error} onClose={rendering.clearError} />
                      ) : null}
                      {composer}
                    </div>
                  </div>
                </>
              )}
            </div>
            {preview && view ? (
              <>
                <hr
                  className="@max-[960px]:hidden group relative m-0 h-auto w-px shrink-0 cursor-col-resize touch-none rounded-full border-0 bg-hairline before:absolute before:inset-y-0 before:-inset-x-1 before:content-[''] hover:bg-hairline-strong focus-visible:bg-focus focus-visible:outline-offset-0"
                  aria-label={t('workspace.resizePreview')}
                  aria-orientation="vertical"
                  aria-valuemin={380}
                  aria-valuemax={760}
                  aria-valuenow={previewWidth || 540}
                  tabIndex={0}
                  onDoubleClick={() => setPreviewWidth(0)}
                  onKeyDown={(event) => {
                    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                      event.preventDefault();
                      setPreviewWidth(
                        Math.max(
                          380,
                          Math.min(
                            760,
                            (previewWidth || 540) + (event.key === 'ArrowLeft' ? 16 : -16),
                          ),
                        ),
                      );
                    }
                  }}
                  onPointerDown={(event) => {
                    event.currentTarget.setPointerCapture(event.pointerId);
                  }}
                  onPointerMove={(event) => {
                    if (
                      event.currentTarget.hasPointerCapture(event.pointerId) &&
                      workspace.current
                    ) {
                      const rect = workspace.current.getBoundingClientRect();
                      setPreviewWidth(
                        Math.round(
                          Math.max(
                            380,
                            Math.min(760, rect.width - 460, rect.right - event.clientX),
                          ),
                        ),
                      );
                    }
                  }}
                />
                <div
                  className="flex min-w-0 shrink-0 flex-col bg-canvas @max-[960px]:w-full @max-[960px]:flex-1"
                  style={preview ? { width: previewWidth || '50%' } : { flex: 1 }}
                >
                  <ArtifactPane
                    key={view.record.id}
                    view={view}
                    artifacts={artifacts}
                    active={
                      artifacts.files.some((file) => file.name === activeArtifact)
                        ? activeArtifact
                        : (artifacts.manifest?.previewEntry ??
                          artifacts.files.find(
                            (file) => file.kind !== 'asset' && file.kind !== 'archive',
                          )?.name ??
                          '')
                    }
                    onTab={setActiveArtifact}
                    onClose={() => setPreview(false)}
                    onFeedback={addFeedback}
                  />
                </div>
              </>
            ) : null}
          </div>
        )}
      </main>
      <SkillAssistantDialog assistant={skillAssistant} />
      {surface.modals.map((modal) => renderModal(modal))}
      {renameTarget ? (
        <RenameDialog
          title={renameTarget.kind === 'project' ? t('nav.renameProject') : t('nav.renameThread')}
          value={
            renameTarget.kind === 'project'
              ? renameTarget.project.name
              : (renameTarget.run.threadTitle ?? renameTarget.run.input).slice(0, 80)
          }
          maxLength={renameTarget.kind === 'project' ? 40 : 80}
          onClose={() => setRenameTarget(null)}
          onRename={async (name) => {
            if (renameTarget.kind === 'project') {
              const previous = renameTarget.project.slug;
              const project = await rendering.updateProject(previous, { name });
              setLocalProjects((items) =>
                items.map((item) => (item === previous ? project.slug : item)),
              );
              setProject((current) => (current === previous ? project.slug : current));
            } else {
              await rendering.updateThread(renameTarget.run.threadId ?? renameTarget.run.id, {
                title: name,
              });
            }
            setRenameTarget(null);
          }}
        />
      ) : null}
      {deleteTarget ? (
        <ConfirmDeleteDialog
          title={deleteTarget.kind === 'project' ? t('nav.deleteProject') : t('nav.deleteThread')}
          description={
            deleteTarget.kind === 'project'
              ? t('nav.deleteProjectHint', { count: deleteTarget.project.runs })
              : t('nav.deleteThreadHint')
          }
          onClose={() => setDeleteTarget(null)}
          onDelete={async () => {
            if (deleteTarget.kind === 'project') {
              const slug = deleteTarget.project.slug;
              await rendering.deleteProject(slug);
              setLocalProjects((items) => items.filter((item) => item !== slug));
              setProject((current) => (current === slug ? 'default' : current));
            } else {
              await rendering.deleteThread(deleteTarget.run.threadId ?? deleteTarget.run.id);
            }
            setDeleteTarget(null);
          }}
        />
      ) : null}
    </div>
  );
}

function PaneState({ label, loading }: { label: string; loading?: boolean }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 text-caption text-muted">
      {loading ? (
        <span className="size-4 animate-spin rounded-full border-[1.5px] border-border border-t-muted" />
      ) : null}
      <span>{label}</span>
    </div>
  );
}
