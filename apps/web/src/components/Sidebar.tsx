import type { TFunction } from 'i18next';
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  FlaskConical,
  Folder,
  FolderPlus,
  GitBranch,
  MoreHorizontal,
  PanelLeftClose,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Search,
  Settings2,
  SquarePen,
  Trash2,
  UsersRound,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { statusLabel } from '../lib/format';
import { cn } from '../lib/utils';
import type { ProjectInfo, RunRecord } from '../types';
import type { PageName } from '../useSurface';
import { BrandMark as Mark } from './BrandMark';
import type { OverlayName } from './Overlay';
import { IconButton, Kbd } from './ui';
import { LanguageSwitcher } from './ui/LanguageSwitcher';

function title(run: RunRecord, t: TFunction) {
  if (run.threadTitle) return run.threadTitle;
  if (run.id === 'demo-airline') return t('nav.demoAirline');
  if (run.id === 'demo-question') return t('nav.demoQuestion');
  return (
    run.input
      .replace(/^(?:帮我)?(?:设计|做|生成)一个/, '')
      .split(/[：:。\n]/)[0]
      .slice(0, 40) || run.input
  );
}
function relativeTime(startedAt: number, t: TFunction) {
  const minutes = Math.max(0, Math.floor((Date.now() - startedAt) / 60000));
  return minutes < 1
    ? t('nav.justNow')
    : minutes < 60
      ? t('nav.minutesAgo', { count: minutes })
      : minutes < 1440
        ? t('nav.hoursAgo', { count: Math.floor(minutes / 60) })
        : t('nav.daysAgo', { count: Math.floor(minutes / 1440) });
}
function dayGroup(run: RunRecord, t: TFunction) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return run.startedAt >= +today
    ? t('nav.today')
    : run.startedAt >= +today - 86400000
      ? t('nav.yesterday')
      : t('nav.earlier');
}

const rowBase =
  'group flex h-10 w-full items-center gap-2.5 rounded-lg px-3 text-left text-label transition-[background-color,color] duration-150';

const statusTone: Record<string, string> = {
  queued: 'border-muted/60',
  running: 'border-foreground/70 bg-foreground/70 animate-pulse',
  done: 'border-muted/45 bg-muted/45',
  failed: 'border-danger bg-danger',
  cancelled: 'rounded-xs border-muted',
};

interface Props {
  runs: RunRecord[];
  needsInput: string[];
  selectedId: string | null;
  projects: ProjectInfo[];
  collapsed: boolean;
  drawer: boolean;
  demo: boolean;
  loading: boolean;
  activePage: PageName;
  onSelect: (id: string | null) => void;
  onToggle: () => void;
  onOverlay: (name: OverlayName) => void;
  onNewInProject: (project: string) => void;
  onRenameProject: (project: ProjectInfo) => void;
  onDeleteProject: (project: ProjectInfo) => void;
  onPinProject: (project: ProjectInfo) => void;
  onRenameThread: (run: RunRecord) => void;
  onDeleteThread: (run: RunRecord) => void;
  onPinThread: (run: RunRecord) => void;
  onDemo: () => void;
  onExitDemo: () => void;
  onLibrary: () => void;
}

function RunEntry({
  run,
  selected,
  needsInput,
  nested = false,
  demo,
  menuOpen,
  onMenu,
  onSelect,
  onRename,
  onDelete,
  onPin,
}: {
  run: RunRecord;
  selected: boolean;
  needsInput: boolean;
  nested?: boolean;
  demo: boolean;
  menuOpen: boolean;
  onMenu: () => void;
  onSelect: (id: string) => void;
  onRename: () => void;
  onDelete: () => void;
  onPin: () => void;
}) {
  const { t, i18n } = useTranslation();
  return (
    <div className="group/entry" onPointerDown={(event) => event.stopPropagation()}>
      <div className="relative">
        <button
          type="button"
          className={cn(
            rowBase,
            'pr-8',
            nested && 'pl-5 text-caption',
            selected
              ? 'bg-surface-tertiary text-foreground'
              : 'text-muted hover:bg-default hover:text-foreground',
          )}
          onClick={() => onSelect(run.id)}
          title={`${run.input}\n${statusLabel(run.status, t)} · ${new Date(run.startedAt).toLocaleString(i18n.language)}`}
          aria-current={selected ? 'page' : undefined}
        >
          <span
            role="img"
            aria-hidden={needsInput ? undefined : true}
            className={cn('size-1.5 shrink-0 rounded-full border', statusTone[run.status])}
            aria-label={needsInput ? t('nav.needsYou') : statusLabel(run.status, t)}
          />
          <span className="min-w-0 flex-1 truncate">{title(run, t)}</span>
          {run.threadPinned ? (
            <Pin size={11} className="shrink-0 text-muted/70" aria-label={t('nav.pinned')} />
          ) : null}
          {needsInput ? (
            <span className="shrink-0 text-micro font-medium text-warning">
              {t('nav.needsYou')}
            </span>
          ) : (
            <span className="shrink-0 text-micro text-muted">{relativeTime(run.startedAt, t)}</span>
          )}
        </button>
        {demo ? null : (
          <button
            type="button"
            className="absolute right-1 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-md text-muted transition-colors hover:bg-surface-tertiary hover:text-foreground focus-visible:bg-surface-tertiary"
            onClick={onMenu}
            aria-label={t('nav.threadActions')}
            aria-expanded={menuOpen}
          >
            <MoreHorizontal size={14} />
          </button>
        )}
      </div>
      {!demo && menuOpen ? (
        <div className="mb-1 ml-4 flex flex-wrap items-center gap-1 rounded-lg border border-hairline bg-surface-secondary p-1">
          <button
            type="button"
            className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-micro text-muted hover:bg-default hover:text-foreground"
            onClick={onPin}
          >
            {run.threadPinned ? <PinOff size={12} /> : <Pin size={12} />}
            {run.threadPinned ? t('nav.unpin') : t('nav.pin')}
          </button>
          <button
            type="button"
            className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-micro text-muted hover:bg-default hover:text-foreground"
            onClick={onRename}
          >
            <Pencil size={12} />
            {t('nav.rename')}
          </button>
          <button
            type="button"
            className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-micro text-danger hover:bg-danger/10"
            onClick={onDelete}
          >
            <Trash2 size={12} />
            {t('nav.delete')}
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function Sidebar({
  runs: allRuns,
  needsInput,
  selectedId,
  projects,
  collapsed,
  drawer,
  demo,
  loading,
  activePage,
  onSelect,
  onToggle,
  onOverlay,
  onNewInProject,
  onRenameProject,
  onDeleteProject,
  onPinProject,
  onRenameThread,
  onDeleteThread,
  onPinThread,
  onDemo,
  onExitDemo,
  onLibrary,
}: Props) {
  const runs = allRuns
    .filter(
      (run, index) =>
        allRuns.findIndex(
          (other) =>
            (other.threadId ?? other.id) === (run.threadId ?? run.id) &&
            other.project === run.project,
        ) === index,
    )
    .map((run) => ({ ...run, input: run.threadInput ?? run.input }));
  const { t } = useTranslation();
  const [openProject, setOpenProject] = useState<string | null>(null);
  const [menuKey, setMenuKey] = useState<string | null>(null);

  // A run/project action panel stays until something outside it is pressed. Entries stop the
  // pointerdown themselves, so pressing the trigger again only has to toggle.
  useEffect(() => {
    if (menuKey === null) return;
    const close = () => setMenuKey(null);
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [menuKey]);
  const selectedProject = allRuns.find((run) => run.id === selectedId)?.project;
  const selectedThread = allRuns.find((run) => run.id === selectedId)?.threadId ?? selectedId;
  const recent = runs.filter((run) => run.project !== openProject);
  const pinned = recent.filter((run) => run.threadPinned);
  const rest = recent.filter((run) => !run.threadPinned).slice(0, 16);
  const waiting = rest.filter((run) => needsInput.includes(run.id));
  const unpinned = rest.filter((run) => !needsInput.includes(run.id));
  const groups = demo
    ? [{ label: t('nav.demoBadge'), runs: recent.slice(0, 16) }]
    : [
        ...(pinned.length ? [{ label: t('nav.pinned'), runs: pinned }] : []),
        ...(waiting.length ? [{ label: t('nav.needsYou'), runs: waiting }] : []),
        ...[t('nav.today'), t('nav.yesterday'), t('nav.earlier')].map((label) => ({
          label,
          runs: unpinned.filter((run) => dayGroup(run, t) === label),
        })),
      ].filter((group) => group.runs.length);

  const navRow = (active: boolean) =>
    cn(
      rowBase,
      active
        ? 'bg-surface-tertiary text-foreground'
        : 'text-foreground/80 hover:bg-default hover:text-foreground',
      '[&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-muted',
    );

  const renderRun = (run: RunRecord, nested = false) => {
    const root = run.threadId ?? run.id;
    const key = `thread:${root}`;
    return (
      <RunEntry
        key={`${nested ? 'nested:' : ''}${run.id}`}
        run={run}
        selected={selectedThread === root}
        needsInput={needsInput.includes(run.id)}
        nested={nested}
        demo={demo}
        menuOpen={menuKey === key}
        onMenu={() => setMenuKey(menuKey === key ? null : key)}
        onSelect={onSelect}
        onRename={() => {
          setMenuKey(null);
          onRenameThread(run);
        }}
        onDelete={() => {
          setMenuKey(null);
          onDeleteThread(run);
        }}
        onPin={() => {
          setMenuKey(null);
          onPinThread(run);
        }}
      />
    );
  };

  return (
    <aside
      className={cn(
        'flex h-full min-h-0 min-w-0 flex-col border-r border-hairline bg-sidebar',
        drawer &&
          'fixed inset-y-0 left-0 z-50 w-[272px] border-r border-hairline shadow-[0_24px_64px_rgb(0_0_0/0.28)]',
        collapsed && 'hidden',
      )}
      aria-label={t('nav.projects')}
    >
      <div className="flex shrink-0 items-center justify-between gap-1.5 px-4 pb-5 pt-5">
        <button
          type="button"
          className="flex min-w-0 items-center gap-2 rounded-md py-1 pr-1 text-label font-semibold tracking-[-0.01em]"
          onClick={() => onSelect(null)}
          aria-label="Rendering"
        >
          <span className="text-accent">
            <Mark size={24} />
          </span>
          <span className="truncate font-semibold tracking-tight text-section">
            Rendering<span className="text-accent">.</span>
          </span>
        </button>
        <IconButton
          id="navigation-close"
          className="shrink-0"
          aria-label={t('nav.collapseSidebar')}
          title={`${t('nav.collapseSidebar')} ⌘B`}
          onPress={onToggle}
        >
          <PanelLeftClose size={16} />
        </IconButton>
      </div>

      <div className="shrink-0 px-3 pb-1">
        <nav className="flex flex-col gap-1" aria-label="Main Navigation">
          <button
            type="button"
            className={cn(
              rowBase,
              'mb-3 h-10 bg-foreground font-medium text-background shadow-card hover:opacity-85',
            )}
            onClick={() => onSelect(null)}
          >
            <SquarePen size={16} strokeWidth={1.7} />
            <span className="min-w-0 flex-1 truncate font-medium">{t('nav.newDesign')}</span>
            <Kbd className="border-transparent bg-transparent opacity-0 transition-opacity group-hover:opacity-100">
              ⌘N
            </Kbd>
          </button>
          <button type="button" className={navRow(false)} onClick={() => onOverlay('commands')}>
            <Search size={16} strokeWidth={1.7} />
            <span className="min-w-0 flex-1 truncate">{t('nav.history')}</span>
            <Kbd className="border-transparent bg-transparent opacity-0 transition-opacity group-hover:opacity-100">
              ⌘K
            </Kbd>
          </button>
          <button
            type="button"
            className={navRow(activePage === 'experts')}
            onClick={() => onOverlay('experts')}
            aria-current={activePage === 'experts' ? 'page' : undefined}
          >
            <UsersRound size={16} strokeWidth={1.7} />
            <span className="min-w-0 flex-1 truncate">{t('nav.experts')}</span>
          </button>
          <button
            type="button"
            className={navRow(activePage === 'workflow')}
            onClick={() => onOverlay('workflow')}
            aria-current={activePage === 'workflow' ? 'page' : undefined}
          >
            <GitBranch size={16} strokeWidth={1.7} />
            <span className="min-w-0 flex-1 truncate">{t('nav.workflows')}</span>
          </button>
          <button
            type="button"
            className={navRow(activePage === 'library')}
            onClick={onLibrary}
            aria-current={activePage === 'library' ? 'page' : undefined}
          >
            <BookOpen size={16} strokeWidth={1.7} />
            <span className="min-w-0 flex-1 truncate">{t('nav.skillLibrary')}</span>
          </button>
        </nav>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-2">
        <section className="mt-5">
          <div className="group/section flex h-7 items-center justify-between pl-2.5 pr-1">
            <span className="text-micro font-medium text-muted">{t('nav.projects')}</span>
            <IconButton
              size="xs"
              aria-label={t('nav.projects')}
              className="opacity-0 transition-opacity group-hover/section:opacity-100 group-focus-within/section:opacity-100"
              onPress={() => onOverlay('project')}
            >
              <Plus size={13} />
            </IconButton>
          </div>
          {projects.length ? (
            projects.map((project) => {
              const menu = menuKey === `project:${project.slug}`;
              const open = openProject === project.slug;
              const projectRuns = runs.filter((run) => run.project === project.slug);
              const name =
                project.slug === 'default' && project.name === '默认项目'
                  ? t('nav.defaultProject')
                  : project.name;
              return (
                <div
                  key={project.slug}
                  className="group/project relative"
                  onPointerDown={(event) => event.stopPropagation()}
                >
                  <div
                    className={cn(
                      rowBase,
                      'relative pr-8',
                      selectedProject === project.slug
                        ? 'text-foreground'
                        : 'text-foreground/75 hover:text-foreground',
                      'hover:bg-default',
                    )}
                  >
                    <button
                      type="button"
                      className="flex h-full min-w-0 flex-1 items-center gap-2.5 text-left"
                      onClick={() => setOpenProject(open ? null : project.slug)}
                      aria-expanded={open}
                    >
                      <span className="grid size-4 shrink-0 place-items-center text-muted">
                        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                      </span>
                      <Folder size={15} strokeWidth={1.7} className="shrink-0 text-muted" />
                      <span className="min-w-0 flex-1 truncate">{name}</span>
                      {project.pinned ? (
                        <Pin
                          size={11}
                          className="shrink-0 text-muted/70"
                          aria-label={t('nav.pinned')}
                        />
                      ) : null}
                      <span className="shrink-0 text-micro text-muted/70 opacity-0 transition-opacity group-hover/project:opacity-100">
                        {project.runs}
                      </span>
                    </button>
                    {demo ? null : (
                      <button
                        type="button"
                        className="absolute right-1 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-md text-muted transition-colors hover:bg-surface-tertiary hover:text-foreground focus-visible:bg-surface-tertiary"
                        onClick={() => setMenuKey(menu ? null : `project:${project.slug}`)}
                        aria-label={t('nav.projectActions')}
                        aria-expanded={menu}
                      >
                        <MoreHorizontal size={14} />
                      </button>
                    )}
                  </div>
                  {!demo && menu ? (
                    <div className="mb-1 ml-4 flex flex-wrap items-center gap-1 rounded-lg border border-hairline bg-surface-secondary p-1">
                      <button
                        type="button"
                        className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-micro text-muted hover:bg-default hover:text-foreground"
                        onClick={() => {
                          setMenuKey(null);
                          onPinProject(project);
                        }}
                      >
                        {project.pinned ? <PinOff size={12} /> : <Pin size={12} />}
                        {project.pinned ? t('nav.unpin') : t('nav.pin')}
                      </button>
                      <button
                        type="button"
                        className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-micro text-muted hover:bg-default hover:text-foreground"
                        onClick={() => {
                          setMenuKey(null);
                          onRenameProject(project);
                        }}
                      >
                        <Pencil size={12} />
                        {t('nav.rename')}
                      </button>
                      <button
                        type="button"
                        className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-micro text-danger hover:bg-danger/10"
                        onClick={() => {
                          setMenuKey(null);
                          onDeleteProject(project);
                        }}
                      >
                        <Trash2 size={12} />
                        {t('nav.delete')}
                      </button>
                    </div>
                  ) : null}
                  {open ? (
                    <div className="mb-1.5 ml-[26px] border-l border-hairline pl-1.5">
                      <button
                        type="button"
                        className="flex h-8 w-full items-center gap-1.5 rounded-md px-2 text-caption text-muted transition-colors hover:bg-default hover:text-foreground"
                        onClick={() => onNewInProject(project.slug)}
                      >
                        <Plus size={12} />
                        {t('nav.newDesign')}
                      </button>
                      {projectRuns.length ? (
                        projectRuns.map((run) => renderRun(run, true))
                      ) : (
                        <p className="px-2 py-1.5 text-micro leading-relaxed text-muted">
                          {t('nav.noRunsInProject')}
                        </p>
                      )}
                    </div>
                  ) : null}
                </div>
              );
            })
          ) : (
            <button type="button" className={navRow(false)} onClick={() => onOverlay('project')}>
              <FolderPlus size={16} strokeWidth={1.7} />
              <span className="min-w-0 flex-1 truncate">{t('nav.newProject')}</span>
            </button>
          )}
        </section>

        <div className="mt-4">
          {loading && !runs.length ? (
            <p className="px-2.5 py-2 text-caption text-muted">{t('nav.syncing')}</p>
          ) : (
            groups.map((group) => (
              <section className="mt-4 first:mt-0" key={group.label}>
                <div className="flex h-7 items-center px-2.5">
                  <span className="text-micro font-medium text-muted">{group.label}</span>
                </div>
                {group.runs.map((run) => renderRun(run))}
              </section>
            ))
          )}
          {!loading && !runs.length ? (
            <p className="px-2.5 py-2 text-caption leading-relaxed text-muted">{t('nav.noRuns')}</p>
          ) : null}
          {runs.length > 16 ? (
            <button
              type="button"
              className="flex h-8 w-full items-center gap-1 rounded-md px-2.5 text-caption text-muted transition-colors hover:text-foreground"
              onClick={() => onOverlay('commands')}
            >
              {t('nav.more')}
              <ChevronRight size={12} />
            </button>
          ) : null}
        </div>
      </div>

      <div className="shrink-0 border-t border-hairline px-2.5 py-2.5">
        <div className="mb-1.5 flex items-center justify-between gap-1">
          <LanguageSwitcher />
          <button
            type="button"
            className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-micro text-muted transition-colors hover:bg-default hover:text-foreground"
            onClick={demo ? onExitDemo : onDemo}
            title={demo ? t('nav.exitDemo') : t('nav.enterDemo')}
          >
            <FlaskConical size={12} strokeWidth={1.8} />
            <span>{demo ? t('nav.exitDemo') : t('nav.enterDemo')}</span>
          </button>
        </div>
        <button
          type="button"
          className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors duration-150 hover:bg-default"
          onClick={() => onOverlay('settings')}
        >
          <span className="grid size-7 shrink-0 place-items-center rounded-full bg-surface-tertiary text-muted">
            <Mark size={14} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-label font-medium">Rendering Studio</span>
            <span className="block truncate text-micro text-muted">{t('nav.settings')}</span>
          </span>
          <Settings2 size={15} className="shrink-0 text-muted" strokeWidth={1.7} />
        </button>
      </div>
    </aside>
  );
}
