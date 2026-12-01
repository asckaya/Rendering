import { Input } from '@heroui/react';
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  Check,
  ExternalLink,
  LoaderCircle,
  Package,
  RotateCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '../lib/utils';
import { useSkillLibrary } from '../useSkillLibrary';
import { MarkdownContent } from './MarkdownContent';
import { Modal } from './Overlay';
import { SkillEvolutionPanel } from './SkillEvolutionPanel';
import { useSkillTitle } from './SkillPicker';
import { Button, IconButton } from './ui';

const origins = [
  { value: 'all' },
  { value: 'builtin' },
  { value: 'marketplace' },
  { value: 'local' },
] as const;

type Origin = (typeof origins)[number]['value'];

/** Queries the marketplace understands; they are sent as-is instead of being localised. */
const suggestedQueries = ['design', 'animation', 'react', 'accessibility'];

function MutedState({
  icon,
  title,
  body,
  action,
}: {
  icon: ReactNode;
  title?: string;
  body: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-4 py-14 text-center">
      {icon}
      {title ? (
        <h3 className="mt-4 max-w-md text-body font-medium text-foreground">{title}</h3>
      ) : null}
      <p className="mt-1.5 max-w-md text-caption leading-relaxed text-muted">{body}</p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function SkillLibraryPanel({
  onClose,
  onChanged,
  embedded = false,
}: {
  onClose: () => void;
  onChanged: () => void;
  embedded?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const skillTitle = useSkillTitle();
  const { state, library } = useSkillLibrary(onChanged);
  const { tab, query, results, pending, inventory, review, mutation, removing } = state;
  const [filter, setFilter] = useState('');
  const [evolutionOpen, setEvolutionOpen] = useState(false);
  const [editingSkillName, setEditingSkillName] = useState<string | undefined>();
  const [origin, setOrigin] = useState<Origin>('all');
  const search = useRef<HTMLInputElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const sourceTitle = useRef<HTMLHeadingElement>(null);
  const focusSearch = useRef(false);
  const id = useId();
  const tabs = ['discover', 'installed'] as const;
  const current = review?.source.skills.find((skill) => skill.name === review.reading);
  const normalized = filter.trim().toLocaleLowerCase();
  function originTitle(value: string) {
    return origins.some((item) => item.value === value)
      ? t(`library.origins.${value as Origin}`)
      : value;
  }
  const visibleSkills = inventory.skills.filter(
    (skill) =>
      (origin === 'all' || skill.origin === origin) &&
      [
        skill.name,
        skillTitle(skill.name),
        skill.description,
        skill.source,
        originTitle(skill.origin),
      ]
        .join(' ')
        .toLocaleLowerCase()
        .includes(normalized),
  );
  const selectedCount = review?.selected.length ?? 0;
  const needsRefresh = review?.expired || review?.invalidated;
  const notice =
    state.notice?.kind === 'installed'
      ? t('library.notice.installed', { count: state.notice.count })
      : state.notice?.kind === 'removed'
        ? t('library.notice.removed', { name: skillTitle(state.notice.name) })
        : '';

  useEffect(() => {
    if (!review && focusSearch.current) {
      search.current?.focus();
      focusSearch.current = false;
    }
  }, [review]);

  useEffect(() => {
    if (review?.source.sourceId) sourceTitle.current?.focus();
  }, [review?.source.sourceId]);

  function changeTab(value: (typeof tabs)[number]) {
    library.changeTab(value);
    content.current?.scrollTo({ top: 0 });
  }

  if (evolutionOpen)
    return (
      <SkillEvolutionPanel
        embedded={embedded}
        initialSkillName={editingSkillName}
        onClose={() => setEvolutionOpen(false)}
        onChanged={onChanged}
      />
    );
  return (
    <Modal
      title={t('library.title')}
      description={t('library.intro.body')}
      embedded={embedded}
      className="h-[min(720px,calc(100dvh-40px))] w-[min(1000px,calc(100vw-40px))] [&>div]:h-full"
      onClose={onClose}
      initialFocus={search}
    >
      <div className="flex shrink-0 flex-col gap-4 border-b border-hairline bg-background-secondary px-8 py-5 max-[680px]:px-5">
        <Button
          variant="accent"
          onPress={() => {
            setEditingSkillName(undefined);
            setEvolutionOpen(true);
          }}
        >
          {t('skillEvolution.openEditor')}
        </Button>
        <div className="flex items-center gap-1" role="tablist" aria-label={t('library.tabsLabel')}>
          {tabs.map((value, index) => (
            <button
              key={value}
              id={`${id}-tab-${value}`}
              type="button"
              role="tab"
              aria-selected={tab === value}
              aria-controls={`${id}-content`}
              tabIndex={tab === value ? 0 : -1}
              disabled={!!mutation}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-caption font-medium',
                'transition-[background-color,color] duration-150 ease-standard disabled:opacity-50',
                tab === value
                  ? 'bg-surface-secondary text-foreground'
                  : 'text-muted hover:bg-surface-secondary/60 hover:text-foreground',
              )}
              onClick={() => changeTab(value)}
              onKeyDown={(event) => {
                if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
                  event.preventDefault();
                  const next =
                    event.key === 'Home'
                      ? 'discover'
                      : event.key === 'End'
                        ? 'installed'
                        : index === 0
                          ? 'installed'
                          : 'discover';
                  changeTab(next);
                  event.currentTarget.parentElement
                    ?.querySelectorAll<HTMLButtonElement>('button')
                    [next === 'discover' ? 0 : 1]?.focus();
                }
              }}
            >
              {value === 'discover' ? (
                <Search size={14} aria-hidden="true" />
              ) : (
                <BookOpen size={14} aria-hidden="true" />
              )}
              {value === 'discover' ? t('library.tabs.discover') : t('library.tabs.installed')}
              {value === 'installed' && inventory.loaded ? (
                <span className="min-w-4 rounded-xs bg-surface-tertiary px-1 text-center text-micro tabular-nums text-muted">
                  {inventory.skills.length}
                </span>
              ) : null}
            </button>
          ))}
        </div>

        {review && tab === 'discover' ? (
          <div className="flex items-center gap-2.5">
            <IconButton
              isDisabled={!!mutation}
              aria-label={t('library.source.back')}
              onPress={() => {
                focusSearch.current = true;
                library.back();
              }}
            >
              <ArrowLeft size={16} />
            </IconButton>
            <div className="min-w-0 flex-1">
              <h3
                ref={sourceTitle}
                tabIndex={-1}
                className="truncate text-body font-medium text-foreground outline-none"
              >
                {review.source.source}
              </h3>
              <p className="mt-0.5 truncate text-micro text-muted">
                {review.source.commit
                  ? t('library.source.meta', {
                      count: review.source.skills.length,
                      commit: review.source.commit.slice(0, 8),
                    })
                  : t('library.source.count', { count: review.source.skills.length })}
              </p>
            </div>
            {review.source.url ? (
              <Button
                variant="outline"
                size="sm"
                isDisabled={state.openingSource}
                onPress={() => void library.openSource()}
              >
                <ExternalLink size={13} aria-hidden="true" />
                {state.openingSource ? t('library.source.opening') : t('library.source.open')}
              </Button>
            ) : null}
          </div>
        ) : (
          <search
            className="flex flex-col gap-2"
            aria-label={
              tab === 'discover'
                ? t('library.search.discoverLabel')
                : t('library.search.installedLabel')
            }
          >
            <label className="text-caption font-medium text-foreground/75" htmlFor={`${id}-search`}>
              {tab === 'discover'
                ? t('library.search.discoverLabel')
                : t('library.search.installedLabel')}
            </label>
            <form
              className="flex h-10 items-center gap-2 rounded-lg border border-field-border bg-field pl-3 pr-1 transition-colors duration-150 ease-standard has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-focus"
              method="get"
              aria-label={
                tab === 'discover'
                  ? t('library.search.discoverForm')
                  : t('library.search.installedForm')
              }
              onSubmit={(event) => {
                event.preventDefault();
                if (tab === 'discover' && !mutation) void library.search();
              }}
            >
              <Search size={16} className="shrink-0 text-muted" aria-hidden="true" />
              <Input
                ref={search}
                id={`${id}-search`}
                name="q"
                type="search"
                enterKeyHint="search"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                aria-describedby={`${id}-search-hint`}
                className="h-full min-w-0 flex-1 rounded-none border-0 bg-transparent p-0 text-label shadow-none text-foreground outline-none placeholder:text-field-placeholder focus:outline-none focus:ring-0 focus:shadow-none"
                placeholder={
                  tab === 'discover'
                    ? t('library.search.discoverPlaceholder')
                    : t('library.search.installedPlaceholder')
                }
                value={tab === 'discover' ? query : filter}
                disabled={!!mutation}
                onChange={(event) => {
                  if (tab === 'discover') library.setQuery(event.target.value);
                  else setFilter(event.target.value);
                }}
              />
              {tab === 'discover' ? (
                <Button
                  type="submit"
                  variant="ink"
                  size="sm"
                  className="mr-0.5"
                  aria-label={t('library.search.submitLabel')}
                  isDisabled={query.trim().length < 2 || !!mutation || !!pending}
                >
                  {pending ? (
                    <LoaderCircle size={14} className="animate-spin" aria-hidden="true" />
                  ) : (
                    <ArrowUpRight size={14} aria-hidden="true" />
                  )}
                  <span>{t('library.search.submit')}</span>
                </Button>
              ) : filter ? (
                <IconButton
                  size="sm"
                  aria-label={t('library.search.clear')}
                  onPress={() => {
                    setFilter('');
                    search.current?.focus();
                  }}
                >
                  <X size={15} />
                </IconButton>
              ) : null}
            </form>
            <p id={`${id}-search-hint`} className="text-caption leading-relaxed text-muted">
              {tab === 'discover'
                ? t('library.search.discoverHint')
                : t('library.search.installedHint')}
            </p>
            {tab === 'installed' ? (
              <fieldset className="m-0 flex min-w-0 flex-wrap items-center gap-1 border-0 p-0">
                <legend className="sr-only">{t('library.filters.label')}</legend>
                {origins.map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    aria-pressed={origin === item.value}
                    className={cn(
                      'h-7 rounded-sm px-2 text-caption transition-colors duration-150 ease-standard',
                      origin === item.value
                        ? 'bg-surface-tertiary text-foreground'
                        : 'text-muted hover:bg-surface-secondary hover:text-foreground',
                    )}
                    onClick={() => setOrigin(item.value)}
                  >
                    {originTitle(item.value)}
                  </button>
                ))}
              </fieldset>
            ) : null}
          </search>
        )}
      </div>

      <div
        ref={content}
        className="@container min-h-0 flex-1 overflow-y-auto px-8 py-5 max-[680px]:px-5"
        id={`${id}-content`}
        role="tabpanel"
        aria-labelledby={`${id}-tab-${tab}`}
        aria-busy={!!pending || !!mutation || (tab === 'installed' && inventory.loading)}
      >
        {state.readError && tab === 'discover' ? (
          <div
            className="mb-3 flex flex-wrap items-center gap-3 rounded-lg border border-danger/25 bg-danger-soft px-3 py-2"
            role="alert"
          >
            <p className="min-w-0 flex-1 text-caption leading-relaxed text-danger-soft-foreground">
              {state.readError}
            </p>
            <Button
              variant="outline"
              size="sm"
              isDisabled={!!pending}
              onPress={() => void library.retryRead()}
            >
              <RotateCw size={13} aria-hidden="true" />
              {t('library.retry')}
            </Button>
          </div>
        ) : null}
        {pending ? (
          <p
            role="status"
            className="flex items-center gap-2 py-1 text-caption leading-relaxed text-muted"
          >
            <LoaderCircle size={14} className="animate-spin" aria-hidden="true" />
            {pending.kind === 'resolve'
              ? t('library.loading.resolve')
              : t('library.loading.search')}
          </p>
        ) : null}

        {tab === 'discover' && !review ? (
          results ? (
            <>
              <div className="mb-1 flex items-baseline justify-between gap-4 px-0.5 py-1">
                <h3 className="min-w-0 truncate text-caption font-medium text-muted">
                  {t('library.results.heading', { query: results.query })}
                </h3>
                <span className="shrink-0 text-micro tabular-nums text-muted">
                  {t('library.results.count', { count: results.skills.length })}
                </span>
              </div>
              <div className="grid grid-cols-1 gap-4 @min-[760px]:grid-cols-2">
                {results.skills.map((skill) => {
                  const existing = inventory.skills.find((item) => item.name === skill.name);
                  return (
                    <article
                      className="flex items-start gap-3 rounded-xl border border-hairline-strong bg-surface p-5 transition-[border-color,box-shadow] hover:border-accent/30 hover:shadow-card"
                      key={`${skill.source}/${skill.name}`}
                    >
                      <span className="grid size-8 shrink-0 place-items-center rounded-md bg-surface-secondary text-muted @max-[520px]:hidden">
                        <Package size={16} strokeWidth={1.5} aria-hidden="true" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <h4 className="truncate text-label font-medium text-foreground">
                          {skillTitle(skill.name)}
                        </h4>
                        <p className="truncate text-caption text-muted">{skill.source}</p>
                        <span className="mt-1 flex flex-wrap items-center gap-1.5 text-micro text-muted">
                          {t('library.results.installs', {
                            installs: new Intl.NumberFormat(i18n.language, {
                              notation: 'compact',
                            }).format(skill.installs),
                          })}
                          {existing ? (
                            <span className="rounded-xs border border-hairline px-1.5 py-px">
                              {existing.source === skill.source
                                ? t('library.results.installed')
                                : t('library.results.sameName')}
                            </span>
                          ) : null}
                        </span>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        isDisabled={!!mutation || !!pending}
                        aria-label={t('library.results.viewLabel', {
                          name: skillTitle(skill.name),
                        })}
                        onPress={() => void library.resolve(skill.source, skill.name)}
                      >
                        {t('library.results.view')}
                        <ArrowUpRight size={13} aria-hidden="true" />
                      </Button>
                    </article>
                  );
                })}
              </div>
              {!results.skills.length ? (
                <MutedState
                  icon={
                    <Search size={22} strokeWidth={1.5} className="text-muted" aria-hidden="true" />
                  }
                  title={t('library.results.emptyTitle')}
                  body={t('library.results.emptyBody')}
                />
              ) : null}
            </>
          ) : !pending && !state.readError ? (
            <div className="mx-auto flex max-w-[720px] flex-col items-center justify-center rounded-2xl border border-hairline bg-background-secondary px-7 py-14 text-center">
              <span className="grid size-12 place-items-center rounded-xl border border-hairline bg-surface-secondary text-muted">
                <BookOpen size={22} strokeWidth={1.5} aria-hidden="true" />
              </span>
              <h3 className="mt-4 max-w-md text-title font-medium tracking-[-0.01em] text-foreground">
                {t('library.intro.title')}
              </h3>
              <p className="mt-1.5 max-w-sm text-caption leading-relaxed text-muted">
                {t('library.intro.body')}
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-1.5">
                {suggestedQueries.map((value) => (
                  <button
                    type="button"
                    key={value}
                    disabled={!!mutation}
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-hairline px-2.5 text-caption text-muted transition-colors duration-150 ease-standard hover:border-hairline-strong hover:bg-surface-secondary hover:text-foreground disabled:opacity-45"
                    onClick={() => void library.search(value)}
                  >
                    {value}
                    <ArrowUpRight size={11} aria-hidden="true" />
                  </button>
                ))}
              </div>
            </div>
          ) : null
        ) : tab === 'discover' && review ? (
          <>
            {needsRefresh ? (
              <div
                className="mb-3 flex flex-wrap items-center gap-3 rounded-lg border border-hairline-strong bg-surface-secondary px-3 py-2"
                role="status"
              >
                <p className="min-w-0 flex-1 text-caption leading-relaxed text-foreground/80">
                  {review.expired ? t('library.review.expired') : t('library.review.invalidated')}
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  isDisabled={!!pending || !!mutation}
                  onPress={() => void library.refreshSource()}
                >
                  <RotateCw size={13} aria-hidden="true" />
                  {t('library.review.reload')}
                </Button>
              </div>
            ) : null}
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2 px-0.5">
              <p className="min-w-0 text-caption leading-relaxed text-muted">
                {t('library.review.caption')}
              </p>
              <span className="shrink-0 text-micro tabular-nums text-muted">
                {t('library.review.selected', { count: selectedCount })}
              </span>
            </div>
            <div className="grid grid-cols-[minmax(180px,0.8fr)_minmax(0,1.2fr)] gap-0 @max-[560px]:grid-cols-1">
              <section
                className="min-w-0 border-r border-hairline pr-3 @max-[560px]:border-r-0 @max-[560px]:border-b @max-[560px]:pb-3 @max-[560px]:pr-0"
                aria-label={t('library.review.listLabel')}
              >
                <div className="flex max-h-90 flex-col overflow-y-auto @max-[560px]:max-h-45">
                  {review.source.skills.map((skill, index) => {
                    const reading = review.reading === skill.name;
                    return (
                      <div
                        key={skill.path}
                        className={cn(
                          'flex items-start gap-2.5 rounded-md px-2 py-2 transition-colors duration-150 ease-standard',
                          reading ? 'bg-surface-tertiary' : 'hover:bg-surface-secondary',
                        )}
                      >
                        <label htmlFor={`${id}-install-${index}`} className="pt-0.5">
                          <Input
                            id={`${id}-install-${index}`}
                            name="skills"
                            value={skill.name}
                            type="checkbox"
                            className="size-3.5 accent-foreground"
                            disabled={!!skill.conflict || !!mutation || !!pending || !!needsRefresh}
                            checked={review.selected.includes(skill.name)}
                            onChange={(event) => library.select(skill.name, event.target.checked)}
                          />
                          <span className="sr-only">
                            {t('library.review.checkboxLabel', {
                              name: skillTitle(skill.name),
                            })}
                          </span>
                        </label>
                        <button
                          type="button"
                          aria-pressed={reading}
                          className="min-w-0 flex-1 text-left"
                          onClick={() => library.readSkill(skill.name)}
                        >
                          <strong className="block truncate text-label font-medium text-foreground">
                            {skillTitle(skill.name)}
                          </strong>
                          <small className="mt-0.5 line-clamp-2 block text-caption leading-relaxed text-muted">
                            {skill.description || skill.name}
                          </small>
                          {skill.conflict ? (
                            <span className="mt-1 block text-caption leading-relaxed text-danger-soft-foreground">
                              {skill.conflict}
                            </span>
                          ) : null}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </section>
              <section
                className="flex min-w-0 flex-col pl-3 @max-[560px]:pl-0 @max-[560px]:pt-3"
                aria-label={t('library.review.readmeLabel')}
              >
                <header className="flex items-baseline justify-between gap-3 pb-2">
                  <h4 className="min-w-0 truncate text-label font-medium text-foreground">
                    {current ? skillTitle(current.name) : t('library.review.pick')}
                  </h4>
                  <span className="shrink-0 text-micro text-muted">SKILL.md</span>
                </header>
                {current?.description ? (
                  <p className="border-t border-hairline py-2 text-caption leading-relaxed text-foreground/80">
                    {current.description}
                  </p>
                ) : null}
                <div className="max-h-96 overflow-auto border-t border-hairline pt-4">
                  <MarkdownContent content={current?.readme || t('library.review.readmeEmpty')} />
                </div>
              </section>
            </div>
            {review.source.duplicates.length ? (
              <p className="mt-3 text-caption leading-relaxed text-warning-soft-foreground">
                {t('library.review.duplicates', { count: review.source.duplicates.length })}
              </p>
            ) : null}
          </>
        ) : (
          <>
            <div className="mb-1 flex items-baseline justify-between gap-4 px-0.5 py-1">
              <h3 className="min-w-0 truncate text-caption font-medium text-muted">
                {filter || origin !== 'all'
                  ? t('library.installed.headingFiltered')
                  : t('library.installed.heading')}
              </h3>
              <span className="shrink-0 text-micro tabular-nums text-muted">
                {t('library.installed.count', { count: visibleSkills.length })}
                {inventory.loading ? t('library.installed.refreshing') : ''}
              </span>
            </div>
            {inventory.error ? (
              <div
                className="mb-3 flex flex-wrap items-center gap-3 rounded-lg border border-danger/25 bg-danger-soft px-3 py-2"
                role="alert"
              >
                <p className="min-w-0 flex-1 text-caption leading-relaxed text-danger-soft-foreground">
                  {t('library.installed.error', { error: inventory.error })}
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  isDisabled={inventory.loading || !!mutation}
                  onPress={() => void library.reloadInstalled()}
                >
                  <RotateCw size={13} aria-hidden="true" />
                  {t('library.review.reload')}
                </Button>
              </div>
            ) : null}
            {!inventory.loaded && inventory.loading ? (
              <p
                role="status"
                className="flex items-center justify-center gap-2 px-4 py-12 text-caption leading-relaxed text-muted"
              >
                <LoaderCircle size={14} className="animate-spin" aria-hidden="true" />
                {t('library.installed.loading')}
              </p>
            ) : null}
            <div className="grid grid-cols-1 gap-4 @min-[760px]:grid-cols-2">
              {visibleSkills.map((skill) => (
                <article
                  key={skill.path}
                  className="flex items-start gap-3 rounded-xl border border-hairline-strong bg-surface p-5 transition-shadow hover:shadow-card"
                >
                  <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-md bg-surface-secondary text-muted @max-[520px]:hidden">
                    <BookOpen size={16} strokeWidth={1.5} aria-hidden="true" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <h4 className="flex flex-wrap items-center gap-1.5 text-label font-medium text-foreground">
                      <span className="min-w-0 truncate">{skillTitle(skill.name)}</span>
                      <span className="rounded-xs border border-hairline px-1.5 py-px text-micro font-normal text-muted">
                        {originTitle(skill.origin)}
                      </span>
                    </h4>
                    <p className="mt-0.5 line-clamp-2 text-caption leading-relaxed text-muted">
                      {skill.description || skill.name}
                    </p>
                    {skill.name.startsWith('ceair-') ? (
                      <Button
                        variant="outline"
                        size="sm"
                        className="mt-3"
                        onPress={() => {
                          setEditingSkillName(skill.name);
                          setEvolutionOpen(true);
                        }}
                      >
                        {t('skillEvolution.edit')}
                      </Button>
                    ) : null}
                    <small className="mt-1 block truncate text-micro text-muted">
                      {skill.source ?? (skill.origin === 'builtin' ? 'Rendering' : skill.path)}
                    </small>
                    {skill.referencedBy.length ? (
                      <small className="mt-0.5 block text-micro leading-relaxed text-foreground/70">
                        {t('library.installed.usedBy', {
                          experts: skill.referencedBy
                            .map((expert) => expert.label)
                            .join(t('library.installed.usedBySeparator')),
                        })}
                      </small>
                    ) : null}
                    {skill.removeBlockedReason && skill.origin === 'marketplace' ? (
                      <small className="mt-0.5 block text-micro leading-relaxed text-warning-soft-foreground">
                        {skill.removeBlockedReason}
                      </small>
                    ) : null}
                  </div>
                  {skill.origin === 'marketplace' ? (
                    <IconButton
                      className="hover:text-danger"
                      aria-label={t('library.installed.removeLabel', {
                        name: skillTitle(skill.name),
                      })}
                      title={skill.removeBlockedReason ?? t('library.installed.removeTitle')}
                      isDisabled={!skill.removable || !!mutation}
                      onPress={() => library.requestRemoval(skill.name)}
                    >
                      {mutation?.kind === 'remove' && mutation.name === skill.name ? (
                        <LoaderCircle size={14} className="animate-spin" />
                      ) : (
                        <Trash2 size={14} />
                      )}
                    </IconButton>
                  ) : null}
                </article>
              ))}
            </div>
            {inventory.loaded && !inventory.error && !visibleSkills.length ? (
              <MutedState
                icon={
                  <BookOpen size={22} strokeWidth={1.5} className="text-muted" aria-hidden="true" />
                }
                title={
                  inventory.skills.length
                    ? t('library.installed.noMatchTitle')
                    : t('library.installed.emptyTitle')
                }
                body={
                  inventory.skills.length
                    ? t('library.installed.noMatchBody')
                    : t('library.installed.emptyBody')
                }
                action={
                  <Button
                    variant="outline"
                    size="sm"
                    onPress={() => {
                      if (inventory.skills.length) {
                        setFilter('');
                        setOrigin('all');
                        search.current?.focus();
                      } else changeTab('discover');
                    }}
                  >
                    {inventory.skills.length
                      ? t('library.installed.clear')
                      : t('library.installed.discover')}
                  </Button>
                }
              />
            ) : null}
          </>
        )}
      </div>

      <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-hairline px-5 py-2.5">
        <div aria-live="polite" className="min-w-0 flex-1 text-caption leading-relaxed">
          {state.error ? (
            <span className="text-danger-soft-foreground">{state.error}</span>
          ) : removing ? (
            <span className="text-foreground/80">
              {t('library.footer.removeConfirm', { name: skillTitle(removing) })}
            </span>
          ) : notice ? (
            <span className="inline-flex items-center gap-1.5 text-success-soft-foreground">
              <Check size={13} aria-hidden="true" />
              {notice}
            </span>
          ) : mutation ? (
            <span className="text-muted">
              {mutation.kind === 'install'
                ? t('library.footer.installing')
                : t('library.footer.removing')}
            </span>
          ) : review ? (
            <span className="text-muted">
              {t('library.footer.selectedNote', { count: selectedCount })}
            </span>
          ) : (
            <span className="text-muted">{t('library.footer.idle')}</span>
          )}
        </div>
        {removing ? (
          <>
            <Button
              variant="ghost"
              size="sm"
              isDisabled={!!mutation}
              onPress={library.cancelRemoval}
            >
              {t('library.footer.cancel')}
            </Button>
            <Button
              variant="ink"
              size="sm"
              isDisabled={!!mutation}
              onPress={() => void library.remove()}
            >
              {mutation ? t('library.footer.removingShort') : t('library.footer.remove')}
            </Button>
          </>
        ) : review && tab === 'discover' ? (
          <Button
            variant="ink"
            size="sm"
            isDisabled={!selectedCount || !!mutation || !!pending || !!needsRefresh}
            onPress={() => void library.install()}
          >
            {mutation?.kind === 'install' ? (
              <LoaderCircle size={14} className="animate-spin" aria-hidden="true" />
            ) : (
              <ArrowDownToLine size={14} aria-hidden="true" />
            )}
            {mutation?.kind === 'install'
              ? t('library.footer.installingShort')
              : t('library.footer.install', { count: selectedCount })}
          </Button>
        ) : (
          <Button variant="outline" size="sm" onPress={onClose}>
            <X size={13} aria-hidden="true" />
            {t('library.footer.done')}
          </Button>
        )}
      </footer>
    </Modal>
  );
}
