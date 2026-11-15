import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  FlaskConical,
  Folder,
  FolderPlus,
  GitBranch,
  PanelLeftClose,
  Plus,
  Search,
  Settings2,
  SquarePen,
  UsersRound,
} from 'lucide-react';
import { useState } from 'react';
import { type RunRecord, statusLabels } from '../types';
import { BrandMark as Mark } from './BrandMark';

function title(run: RunRecord) {
  if (run.id === 'demo-airline') return '东方航空官网首页';
  if (run.id === 'demo-question') return '个人作品集';
  return (
    run.input
      .replace(/^(?:帮我)?(?:设计|做|生成)一个/, '')
      .split(/[：:。\n]/)[0]
      .slice(0, 40) || run.input
  );
}
function relativeTime(startedAt: number) {
  const minutes = Math.max(0, Math.floor((Date.now() - startedAt) / 60000));
  return minutes < 1
    ? '刚刚'
    : minutes < 60
      ? `${minutes}分`
      : minutes < 1440
        ? `${Math.floor(minutes / 60)}时`
        : `${Math.floor(minutes / 1440)}天`;
}
function dayGroup(run: RunRecord) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return run.startedAt >= +today ? '今天' : run.startedAt >= +today - 86400000 ? '昨天' : '更早';
}
interface Props {
  runs: RunRecord[];
  needsInput: string[];
  selectedId: string | null;
  projects: string[];
  collapsed: boolean;
  demo: boolean;
  loading: boolean;
  onSelect: (id: string | null) => void;
  onToggle: () => void;
  onOverlay: (name: 'commands' | 'experts' | 'workflow' | 'settings' | 'project') => void;
  onNewInProject: (project: string) => void;
  onDemo: () => void;
  onExitDemo: () => void;
  onLibrary: () => void;
}
function RunEntry({
  run,
  selected,
  needsInput,
  nested = false,
  onSelect,
}: {
  run: RunRecord;
  selected: boolean;
  needsInput: boolean;
  nested?: boolean;
  onSelect: (id: string) => void;
}) {
  return (
    <button
      type="button"
      className={`run-row ${selected ? 'selected' : ''} ${nested ? 'nested-run' : ''}`}
      onClick={() => onSelect(run.id)}
      title={`${run.input}\n${statusLabels[run.status]} · ${new Date(run.startedAt).toLocaleString('zh-CN')}`}
      aria-current={selected ? 'page' : undefined}
    >
      {run.status !== 'done' ? (
        <span
          role="img"
          className={`run-status ${needsInput ? 'needs-input' : run.status}`}
          aria-label={needsInput ? '需要你回答' : statusLabels[run.status]}
        />
      ) : null}
      <span className="run-row-title">{title(run)}</span>
      {needsInput ? (
        <span className="needs-input-badge">需要你</span>
      ) : (
        <span className="run-row-time">{relativeTime(run.startedAt)}</span>
      )}
    </button>
  );
}
export function Sidebar({
  runs,
  needsInput,
  selectedId,
  projects,
  collapsed,
  demo,
  loading,
  onSelect,
  onToggle,
  onOverlay,
  onNewInProject,
  onDemo,
  onExitDemo,
  onLibrary,
}: Props) {
  const [openProject, setOpenProject] = useState<string | null>(null);
  const selectedProject = runs.find((run) => run.id === selectedId)?.project;
  const recent = runs.filter((run) => run.project !== openProject).slice(0, 16);
  const waiting = recent.filter((run) => needsInput.includes(run.id));
  const rest = recent.filter((run) => !needsInput.includes(run.id));
  const groups = demo
    ? [{ label: '示例任务', runs: recent }]
    : [
        ...(waiting.length ? [{ label: '需要你', runs: waiting }] : []),
        ...['今天', '昨天', '更早'].map((label) => ({
          label,
          runs: rest.filter((run) => dayGroup(run) === label),
        })),
      ].filter((group) => group.runs.length);
  return (
    <aside className={`sidebar ${collapsed ? 'collapsed' : ''}`} aria-label="工作空间">
      <div className="sidebar-surface">
        <div className="sidebar-titlebar">
          <button
            type="button"
            className="icon-button collapse-button"
            id="navigation-close"
            aria-label="收起侧栏"
            title="收起侧栏 ⌘B"
            onClick={onToggle}
          >
            <PanelLeftClose size={17} />
          </button>
        </div>
        <div className="sidebar-primary">
          <button
            type="button"
            className="sidebar-brand"
            onClick={() => onSelect(null)}
            aria-label="Rendering 首页"
          >
            <Mark size={18} />
            <span>Rendering</span>
          </button>
          <nav className="main-nav" aria-label="主导航">
            <button
              type="button"
              className={`nav-row new-task ${selectedId === null ? 'active-nav' : ''}`}
              onClick={() => onSelect(null)}
            >
              <SquarePen size={17} />
              <span>新建设计</span>
              <kbd>⌘ N</kbd>
            </button>
            <button type="button" className="nav-row" onClick={() => onOverlay('commands')}>
              <Search size={17} />
              <span>搜索任务</span>
              <kbd>⌘ K</kbd>
            </button>
            <button type="button" className="nav-row" onClick={() => onOverlay('experts')}>
              <UsersRound size={17} />
              <span>专家团队</span>
            </button>
            <button type="button" className="nav-row" onClick={() => onOverlay('workflow')}>
              <GitBranch size={17} />
              <span>工作流</span>
            </button>
            <button type="button" className="nav-row" onClick={onLibrary}>
              <BookOpen size={17} />
              <span>技能库</span>
            </button>
          </nav>
        </div>
        <div className="sidebar-scroll">
          <section className="sidebar-section">
            <div className="sidebar-section-title">
              <span>项目</span>
              <button
                type="button"
                className="icon-button section-action"
                aria-label="新建项目"
                onClick={() => onOverlay('project')}
              >
                <Plus size={15} />
              </button>
            </div>
            {projects.length ? (
              projects.map((project) => (
                <div className="project-group" key={project}>
                  <button
                    type="button"
                    className={`nav-row project-row ${selectedProject === project ? 'current-project' : ''}`}
                    onClick={() => {
                      setOpenProject(openProject === project ? null : project);
                    }}
                    aria-expanded={openProject === project}
                  >
                    <span className="folder-disclosure">
                      <Folder size={16} />
                      {openProject === project ? (
                        <ChevronDown size={14} />
                      ) : (
                        <ChevronRight size={14} />
                      )}
                    </span>
                    <span>{project === 'default' ? '默认项目' : project}</span>
                    <span className="project-count">
                      {runs.filter((run) => run.project === project).length}
                    </span>
                  </button>
                  {openProject === project ? (
                    <div className="project-children">
                      <button
                        type="button"
                        className="empty-project"
                        onClick={() => onNewInProject(project)}
                      >
                        在此项目新建设计
                      </button>
                      {runs.filter((run) => run.project === project).length ? (
                        runs
                          .filter((run) => run.project === project)
                          .map((run) => (
                            <RunEntry
                              key={run.id}
                              run={run}
                              selected={selectedId === run.id}
                              needsInput={needsInput.includes(run.id)}
                              nested
                              onSelect={onSelect}
                            />
                          ))
                      ) : (
                        <p className="sidebar-empty">这个项目还没有设计记录。</p>
                      )}
                    </div>
                  ) : null}
                </div>
              ))
            ) : (
              <button
                type="button"
                className="nav-row create-first-project"
                onClick={() => onOverlay('project')}
              >
                <FolderPlus size={16} />
                <span>新建项目</span>
              </button>
            )}
          </section>
          <div className="recent-section">
            {loading && !runs.length ? (
              <p className="sidebar-empty">正在同步任务…</p>
            ) : (
              groups.map((group) => (
                <section className="sidebar-section history-group" key={group.label}>
                  <div className="sidebar-section-title">
                    <span>{group.label}</span>
                  </div>
                  {group.runs.map((run) => (
                    <RunEntry
                      key={run.id}
                      run={run}
                      selected={selectedId === run.id}
                      needsInput={needsInput.includes(run.id)}
                      onSelect={onSelect}
                    />
                  ))}
                </section>
              ))
            )}
            {!loading && !runs.length ? (
              <p className="sidebar-empty">新的设计会出现在这里。</p>
            ) : null}
            {runs.length > 16 ? (
              <button type="button" className="all-runs-link" onClick={() => onOverlay('commands')}>
                搜索更多任务
                <ChevronRight size={12} />
              </button>
            ) : null}
          </div>
        </div>
        <div className="sidebar-bottom">
          <button type="button" className="demo-switch" onClick={demo ? onExitDemo : onDemo}>
            <FlaskConical size={15} />
            <span>{demo ? '返回真实工作区' : '示例工作区'}</span>
            {demo ? <span className="tiny-label">演示中</span> : <ChevronRight size={12} />}
          </button>
          <button type="button" className="profile" onClick={() => onOverlay('settings')}>
            <span className="avatar">
              <Mark size={17} />
            </span>
            <span className="profile-info">
              我的工作空间
              <small>设置与偏好</small>
            </span>
            <Settings2 size={16} />
          </button>
        </div>
      </div>
    </aside>
  );
}
