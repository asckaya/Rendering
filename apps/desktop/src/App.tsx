import type { ElementFeedback } from '@rendering/backend/contracts';
import {
  ArrowUpRight,
  BookOpen,
  ChevronRight,
  Lightbulb,
  Palette,
  PanelLeft,
  PanelRightClose,
  PanelRightOpen,
  PenLine,
  Search,
  Sparkles,
} from 'lucide-react';
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { ArtifactPane } from './components/ArtifactPane';
import { Composer, ErrorBanner } from './components/Composer';
import { Conversation } from './components/Conversation';
import { HomeHeading } from './components/HomeHeading';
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
import { SkillLibraryPanel } from './components/SkillLibraryPanel';
import { TaskOptionsPanel, type TaskSection } from './components/TaskOptionsPanel';
import { demoMetadata, demoRun } from './demo';
import { useArtifacts } from './useArtifacts';
import { useDemoExperts } from './useDemoExperts';
import { useCompactNavigation } from './useLayout';
import { useMetadata } from './useMetadata';
import { useRendering } from './useRendering';
import { useSettings } from './useSettings';
import { useTaskDraft } from './useTaskDraft';

function readPreference<T>(key: string, fallback: T): T {
  try {
    const value = localStorage.getItem(`rendering.v1.${key}`);
    return value ? (JSON.parse(value) as T) : fallback;
  } catch {
    return fallback;
  }
}
const suggestions = [
  {
    icon: PenLine,
    label: '从一个页面开始',
    prompt: '帮我设计一个品牌官网首页，整体简洁、有品质感，突出核心产品和品牌故事。',
  },
  {
    icon: Sparkles,
    label: '让现有界面焕新',
    prompt: '我想重新设计现有页面。请先帮我梳理信息层级，再优化排版、配色与交互细节。',
  },
  {
    icon: Lightbulb,
    label: '探索一个新想法',
    prompt: '我有一个新产品的想法，想先探索几个界面方向。请帮我明确目标用户和最重要的使用场景。',
  },
];

export function App() {
  const rendering = useRendering();
  const [project, setProject] = useState('default');
  const settings = useSettings(rendering.connected);
  const demoExperts = useDemoExperts();
  const taskDraft = useTaskDraft(`${rendering.selectedId ?? 'new'}:${project}`);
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
      setDockHeight(Math.ceil(entry.contentRect.height)),
    );
    dockObserver.current.observe(element);
  };
  const view = rendering.view;
  const artifacts = useArtifacts(view, rendering.connected);
  const catalog = useMetadata(rendering.connected);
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
      document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', scheme);
      document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute('content', scheme === 'dark' ? '#212121' : '#ffffff');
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
  function showDemo() {
    if (!demo) realProject.current = project;
    setDemo(true);
    select(demoRun.record.id);
    setActiveArtifact('page.html');
    setPreview(true);
  }
  function send() {
    if ((!draft.trim() && !feedback.length) || rendering.busyId || demo) return;
    const input = draft.trim() || '请按区块意见修改本轮作品。';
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
      taskDraft.options,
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
  const composer = (
    <Composer
      value={draft}
      onChange={setDraft}
      onSend={send}
      activity={demo ? 'demo' : rendering.activity}
      onStop={rendering.stop}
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
        )?.title ?? '协作团队'
      }
    >
      <div className="task-options-row">
        <button type="button" onClick={() => taskOptions('design')}>
          <Palette size={15} />
          <span>设计与交付</span>
        </button>
        <button type="button" onClick={() => taskOptions('skills')}>
          <BookOpen size={15} />
          <span>技能与规则</span>
          {(taskDraft.options.additionalSkills?.length ?? 0) +
            (taskDraft.options.instructions?.length ?? 0) >
          0 ? (
            <span className="task-options-count">
              {(taskDraft.options.additionalSkills?.length ?? 0) +
                (taskDraft.options.instructions?.length ?? 0)}
            </span>
          ) : null}
        </button>
      </div>
    </Composer>
  );

  return (
    <div
      className={`app-shell ${!navigationVisible ? 'sidebar-is-collapsed' : ''} ${compactNavigation ? 'navigation-overlay' : ''} ${window.rendering ? 'native-app' : 'browser-app'}`}
    >
      {compactNavigation && navigationDrawer ? (
        <button
          type="button"
          className="navigation-backdrop"
          aria-label="关闭导航"
          onClick={() => setNavigationDrawer(false)}
        />
      ) : null}
      <Sidebar
        runs={runs}
        needsInput={rendering.needsInput}
        selectedId={rendering.selectedId}
        projects={projects}
        collapsed={!navigationVisible}
        demo={demo}
        loading={rendering.initialLoading}
        onSelect={select}
        onToggle={toggleNavigation}
        onOverlay={setOverlay}
        onNewInProject={(name) => {
          setProject(name);
          taskDraft.newTask(name);
          void rendering.select(null);
          setPreview(false);
          setNavigationDrawer(false);
        }}
        onDemo={showDemo}
        onExitDemo={exitDemo}
        onLibrary={() => setLibraryOpen(true)}
      />
      <main className="workspace" ref={workspace} inert={compactNavigation && navigationDrawer}>
        <header className="workspace-header">
          <div className="header-left">
            <button
              type="button"
              className="icon-button sidebar-open-button"
              ref={navigationTrigger}
              title="展开侧栏 ⌘B"
              aria-label="展开侧栏"
              onClick={toggleNavigation}
            >
              <PanelLeft size={19} />
            </button>
            {!home && view ? (
              <>
                <span className="header-project">
                  {view.record.project === 'default' ? '默认项目' : view.record.project}
                </span>
                <ChevronRight className="breadcrumb-divider" size={13} />
              </>
            ) : null}
            <div className="workspace-name">
              <span>
                {home
                  ? '新建设计'
                  : view?.record.id === 'demo-airline'
                    ? '东方航空 · 官网首页'
                    : view?.record.id === 'demo-question'
                      ? '我的个人作品集'
                      : view?.record.input || '设计任务'}
              </span>
            </div>
          </div>
          <div className="header-right">
            <button
              type="button"
              className="icon-button"
              aria-label="搜索任务与命令"
              title="搜索任务与命令 ⌘K"
              onClick={() => setOverlay('commands')}
            >
              <Search size={17} />
            </button>
            {!home && view ? (
              <nav className="view-switch" aria-label="工作区视图">
                <button
                  type="button"
                  aria-pressed={!preview}
                  className={preview ? '' : 'active'}
                  onClick={() => setPreview(false)}
                >
                  对话
                </button>
                <button
                  type="button"
                  aria-pressed={preview}
                  className={preview ? 'active' : ''}
                  onClick={() => setPreview(true)}
                >
                  预览
                </button>
              </nav>
            ) : null}
            {demo && home ? (
              <button type="button" className="header-demo-button" onClick={showDemo}>
                查看示例
                <ArrowUpRight size={14} />
              </button>
            ) : !home ? (
              <button
                type="button"
                className="icon-button preview-toggle"
                aria-label={preview ? '收起产物' : '展开产物'}
                title={preview ? '收起产物' : '展开产物'}
                onClick={() => setPreview(!preview)}
              >
                {preview ? <PanelRightClose size={19} /> : <PanelRightOpen size={19} />}
              </button>
            ) : null}
          </div>
        </header>
        <div
          className={`workspace-body ${preview && view ? 'has-preview' : ''}`}
          style={{ '--preview-width': previewWidth ? `${previewWidth}px` : '50%' } as CSSProperties}
        >
          <div
            className="chat-column"
            style={{ '--composer-dock': `${dockHeight}px` } as CSSProperties}
          >
            {home ? (
              <div className="home-screen">
                <div className="home-center">
                  <HomeHeading />
                  {rendering.error ? (
                    <ErrorBanner message={rendering.error} onClose={rendering.clearError} />
                  ) : null}
                  {composer}
                  <div className="suggestions">
                    {suggestions.map((item) => (
                      <button
                        type="button"
                        key={item.label}
                        onClick={() => {
                          setDraft(item.prompt);
                          document.getElementById('design-input')?.focus();
                        }}
                      >
                        <item.icon size={15} />
                        {item.label}
                      </button>
                    ))}
                  </div>
                  <button type="button" className="home-example" onClick={showDemo}>
                    看看一次完整的设计
                    <ArrowUpRight size={13} />
                  </button>
                </div>
                <div className="home-footer">
                  <span>
                    <span className="mini-dot" />
                    Rendering
                  </span>
                  <span>设计 · 实现 · 评审</span>
                </div>
              </div>
            ) : (
              <>
                {rendering.loading && !view ? (
                  <div className="pane-state">
                    <span className="loading-spinner" />
                    正在打开设计…
                  </div>
                ) : view ? (
                  <Conversation
                    key={view.record.id}
                    view={view}
                    artifacts={artifacts.files}
                    onArtifact={artifact}
                    onAnswer={(answers) => rendering.answer(view, answers)}
                    onRetry={() => {
                      setDraft(view.record.input);
                      document.getElementById('design-input')?.focus();
                    }}
                    showTech={tech}
                    previewOpen={preview}
                    controllable={
                      rendering.activity === 'running' || rendering.activity === 'stopping' || demo
                    }
                  />
                ) : (
                  <div className="pane-state">
                    <p>这个任务暂时无法打开。</p>
                    <button type="button" className="secondary-button" onClick={() => select(null)}>
                      回到新建设计
                    </button>
                  </div>
                )}
                <div className="conversation-bottom" ref={dock}>
                  {rendering.error ? (
                    <ErrorBanner message={rendering.error} onClose={rendering.clearError} />
                  ) : null}
                  {composer}
                </div>
              </>
            )}
          </div>
          {preview && view ? (
            <>
              <hr
                className="pane-splitter"
                aria-label="调整预览宽度"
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
                  if (event.currentTarget.hasPointerCapture(event.pointerId) && workspace.current) {
                    const rect = workspace.current.getBoundingClientRect();
                    setPreviewWidth(
                      Math.round(
                        Math.max(380, Math.min(760, rect.width - 460, rect.right - event.clientX)),
                      ),
                    );
                  }
                }}
              />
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
            </>
          ) : null}
        </div>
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
