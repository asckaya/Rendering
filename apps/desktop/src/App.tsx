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
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArtifactPane } from './components/ArtifactPane';
import { Composer, ErrorBanner } from './components/Composer';
import { Conversation } from './components/Conversation';
import {
  CommandsOverlay,
  ExpertsOverlay,
  type OverlayName,
  ProjectOverlay,
  type Theme,
  WorkflowOverlay,
} from './components/Overlay';
import { SettingsPanel } from './components/SettingsPanel';
import { Sidebar } from './components/Sidebar';
import { SkillAssistantDialog } from './components/SkillAssistantDialog';
import { SkillLibraryPanel } from './components/SkillLibraryPanel';
import { StudioHome } from './components/StudioHome';
import { TaskOptionsPanel, type TaskSection } from './components/TaskOptionsPanel';
import { IconButton, Segmented } from './components/ui';
import { demoMetadata, demoRun } from './demo';
import { cn } from './lib/utils';
import { useArtifacts } from './useArtifacts';
import { useDemoExperts } from './useDemoExperts';
import { useCompactNavigation } from './useLayout';
import { useMetadata } from './useMetadata';
import { useRendering } from './useRendering';
import { useSettings } from './useSettings';
import { useSkillAssistant } from './useSkillAssistant';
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
  const [activeArtifact, setActiveArtifact] = useState('page.html');
  const [overlay, setOverlay] = useState<OverlayName | null>(null);
  const [page, setPage] = useState<'experts' | 'workflow' | 'library' | null>(null);
  const [libraryOpen, setLibraryOpen] = useState(false);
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
  const projects = Array.from(new Set([...runs.map((run) => run.project), ...localProjects]));
  const home = rendering.selectedId === null;
  const catalogProps = {
    data: demo ? demoMetadata : catalog.data,
    loading: !demo && catalog.loading,
    error: demo ? '' : catalog.error || (!rendering.connected ? rendering.connectionError : ''),
    demo,
    onRefresh: () => {
      void rendering.refresh();
      void catalog.refresh();
    },
    onClose: () => setOverlay(null),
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
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && navigationDrawer && !overlay) {
        event.preventDefault();
        setNavigationDrawer(false);
        return;
      }
      if (!(event.metaKey || event.ctrlKey)) return;
      if (libraryOpen) return;
      if (event.key.toLowerCase() === 'k' || (event.shiftKey && event.key.toLowerCase() === 'p')) {
        event.preventDefault();
        setOverlay((previous) => (previous === 'commands' ? null : 'commands'));
      } else if (event.key.toLowerCase() === 'b') {
        event.preventDefault();
        toggleNavigation();
      } else if (event.key.toLowerCase() === 'n') {
        event.preventDefault();
        select(null);
        setPreview(false);
        setOverlay(null);
      } else if (event.key === ',') {
        event.preventDefault();
        setOverlay('settings');
      } else if (event.key === '.') {
        event.preventDefault();
        rendering.stop();
      }
    };
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  });

  function select(id: string | null) {
    setPage(null);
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
    if (name === 'experts' || name === 'workflow') {
      setPage(name);
      setOverlay(null);
    } else setOverlay(name);
  }
  function showDemo() {
    if (!demo) realProject.current = project;
    setDemo(true);
    select(demoRun.record.id);
    setProject(demoRun.record.project);
    setActiveArtifact('page.html');
    setPreview(true);
  }
  async function send() {
    if ((!draft.trim() && !feedback.length) || rendering.busyId || demo || skillAssistant.busy)
      return;
    const input = draft.trim() || t('composer.defaultFeedbackPrompt');
    if (rendering.connected && (await skillAssistant.intercept(input, () => sendPage(input, true))))
      return;
    sendPage(input);
  }
  function sendPage(input: string, pageOnly = false) {
    if (!rendering.connected || rendering.busyId) {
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
        ...(taskDraft.options.conversation !== 'new' &&
        rendering.view &&
        rendering.view.record.project === project &&
        !demo
          ? { parentRunId: rendering.view.record.id }
          : {}),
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
    setOverlay('task');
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
      value={draft}
      onChange={setDraft}
      onSend={send}
      activity={demo ? 'demo' : skillAssistant.busy ? 'submitting' : rendering.activity}
      onStop={skillAssistant.busy ? skillAssistant.close : rendering.stop}
      project={project}
      projects={projects}
      onProject={setProject}
      onNewProject={() => setOverlay('project')}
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
        activePage={page}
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
        onDemo={showDemo}
        onExitDemo={exitDemo}
        onLibrary={() => {
          setPage('library');
          setNavigationDrawer(false);
        }}
      />
      <main
        className="relative flex min-h-0 min-w-0 flex-col overflow-clip bg-canvas"
        ref={workspace}
        inert={compactNavigation && navigationDrawer}
      >
        <header
          className={cn(
            'relative z-30 flex h-12 shrink-0 items-center justify-between gap-4 border-b border-hairline bg-canvas pr-4',
            navigationVisible ? 'pl-5' : 'pl-5',
          )}
        >
          <div className="no-drag flex min-w-0 items-center gap-1.5">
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
                  {view.record.project === 'default'
                    ? t('nav.defaultProject')
                    : view.record.project}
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
                    : view?.record.input || t('nav.newDesign')}
              </h1>
            )}
          </div>
          <div className="no-drag flex h-9 items-center gap-1">
            <IconButton
              aria-label={t('workspace.searchTasks')}
              title={t('workspace.searchTasks')}
              onPress={() => setOverlay('commands')}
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
        {page === 'experts' ? (
          <ExpertsOverlay
            {...catalogProps}
            embedded
            state={settings}
            demoState={demoExperts}
            onSaved={() => void catalog.refresh()}
            onLibrary={() => setLibraryOpen(true)}
            onClose={() => setPage(null)}
          />
        ) : page === 'workflow' ? (
          <WorkflowOverlay {...catalogProps} embedded onClose={() => setPage(null)} />
        ) : page === 'library' ? (
          <SkillLibraryPanel
            embedded
            onClose={() => setPage(null)}
            onChanged={() => {
              void catalog.refresh();
              void settings.refresh();
            }}
          />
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
      {overlay === 'experts' ? (
        <ExpertsOverlay
          {...catalogProps}
          state={settings}
          demoState={demoExperts}
          onSaved={() => void catalog.refresh()}
          onLibrary={() => setLibraryOpen(true)}
        />
      ) : null}
      {overlay === 'workflow' ? <WorkflowOverlay {...catalogProps} /> : null}
      {overlay === 'settings' ? (
        <SettingsPanel
          state={settings}
          theme={theme}
          setTheme={setTheme}
          tech={tech}
          setTech={setTech}
          onSaved={() => {
            void catalog.refresh();
          }}
          onClose={() => setOverlay(null)}
        />
      ) : null}
      {overlay === 'task' ? (
        <TaskOptionsPanel
          snapshot={settings.snapshot}
          loading={settings.loading}
          error={settings.error}
          demo={demo}
          options={taskDraft.options}
          onChange={taskDraft.setOptions}
          initialSection={taskSection}
          onRefresh={() => void settings.refresh()}
          onClose={() => setOverlay(null)}
          onLibrary={() => setLibraryOpen(true)}
        />
      ) : null}
      {overlay === 'project' ? (
        <ProjectOverlay
          projects={projects}
          onClose={() => setOverlay(null)}
          onCreate={(name) => {
            setLocalProjects((previous) => [...previous, name]);
            setProject(name);
            taskDraft.newTask(name);
            void rendering.select(null);
            setPreview(false);
            setNavigationDrawer(false);
            setOverlay(null);
          }}
        />
      ) : null}
      {overlay === 'commands' ? (
        <CommandsOverlay
          hasMore={!demo && rendering.hasMoreHistory}
          onLoadMore={rendering.loadMoreHistory}
          runs={runs}
          onSelect={select}
          onClose={() => setOverlay(null)}
          onAction={(action) => {
            if (action === 'new') {
              select(null);
              setOverlay(null);
            } else setOverlay(action);
          }}
        />
      ) : null}
      <SkillAssistantDialog assistant={skillAssistant} />
      {libraryOpen ? (
        <SkillLibraryPanel
          onClose={() => setLibraryOpen(false)}
          onChanged={() => {
            void catalog.refresh();
            void settings.refresh();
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
