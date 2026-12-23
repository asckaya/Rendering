import { Checkbox } from '@heroui/react';
import {
  KNOWLEDGE_KINDS,
  type KnowledgeEntry,
  type KnowledgeKind,
  type KnowledgeSearchHit,
  type KnowledgeSearchResult,
  type KnowledgeSourceDetail,
  type KnowledgeSourceSummary,
  type KnowledgeVersionStatus,
  type KnowledgeVersionSummary,
  type ProjectInfo,
} from '@rendering/backend/contracts';
import {
  BookOpen,
  Check,
  Clock,
  FileText,
  History,
  LoaderCircle,
  Plus,
  RotateCw,
  Search,
  Upload,
  X,
} from 'lucide-react';
import {
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { encodeBase64 } from '../lib/encoding';
import { cn } from '../lib/utils';
import { Modal } from './Overlay';
import { controlClass } from './SettingsFields';
import { Button, IconButton } from './ui';
import { Select } from './ui/Select';

const GLOBAL_SCOPE = '__global__';
const ACCEPTED_FILES = '.md,.markdown,.txt,.html,.htm,.json,.pdf,.docx';
const MAX_FILE_BYTES = 16 * 1024 * 1024;
const EXAMPLE_QUERIES = ['A12', '异常列表'] as const;

type Tab = 'search' | 'sources';
type KindFilter = KnowledgeKind | 'all';

interface Notice {
  readonly kind: 'imported' | 'published';
  readonly version: number;
  readonly published?: boolean;
}

interface ImportTarget {
  readonly sourceId?: string;
  readonly title?: string;
}

function message(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

function formatDate(ms: number, language: string): string {
  return new Date(ms).toLocaleString(language, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function KnowledgePanel({
  embedded = false,
  project,
  projects,
  onClose,
}: {
  embedded?: boolean;
  project: string;
  projects: readonly ProjectInfo[];
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const [admin, setAdmin] = useState(false);
  const [tab, setTab] = useState<Tab>('search');

  const [sources, setSources] = useState<KnowledgeSourceSummary[] | null>(null);
  const [sourcesLoading, setSourcesLoading] = useState(false);
  const [sourcesError, setSourcesError] = useState('');
  const [filter, setFilter] = useState('');

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);
  const [detail, setDetail] = useState<KnowledgeSourceDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [publishingId, setPublishingId] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<KindFilter>('all');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [results, setResults] = useState<KnowledgeSearchResult | null>(null);

  const [notice, setNotice] = useState<Notice | null>(null);
  const [importTarget, setImportTarget] = useState<ImportTarget | null>(null);

  const sourceSeq = useRef(0);
  const detailSeq = useRef(0);
  const searchSeq = useRef(0);

  useEffect(() => {
    let cancelled = false;
    void api.session().then((info) => {
      if (!cancelled) setAdmin(info.admin === true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(
    () => () => {
      sourceSeq.current += 1;
      detailSeq.current += 1;
      searchSeq.current += 1;
    },
    [],
  );

  useEffect(() => {
    searchSeq.current += 1;
    setResults(null);
    setSearchError('');
    setSearching(false);
  }, [project]);

  const loadSources = useCallback(async () => {
    const seq = ++sourceSeq.current;
    setSourcesLoading(true);
    setSourcesError('');
    try {
      const list = await api.knowledge();
      if (seq !== sourceSeq.current) return;
      setSources(list);
    } catch (error) {
      if (seq === sourceSeq.current) setSourcesError(message(error));
    } finally {
      if (seq === sourceSeq.current) setSourcesLoading(false);
    }
  }, []);

  useEffect(() => {
    if (admin) void loadSources();
  }, [admin, loadSources]);

  const openDetail = useCallback(async (sourceId: string, versionId?: string) => {
    const seq = ++detailSeq.current;
    setDetailLoading(true);
    setDetailError('');
    try {
      const result = await api.knowledgeSource(sourceId, versionId);
      if (seq !== detailSeq.current) return;
      setDetail(result);
      setSelectedId(result.id);
      setSelectedVersionId(result.selectedVersionId ?? null);
    } catch (error) {
      if (seq === detailSeq.current) setDetailError(message(error));
    } finally {
      if (seq === detailSeq.current) setDetailLoading(false);
    }
  }, []);

  function projectLabel(slug: string | null): string {
    if (slug === null) return t('knowledge.scope.global');
    const item = projects.find((candidate) => candidate.slug === slug);
    if (slug === 'default' && (!item || item.name === '默认项目' || item.name === 'default'))
      return t('nav.defaultProject');
    return item?.name ?? slug;
  }

  function changeTab(value: Tab) {
    setTab(value);
    setNotice(null);
  }

  function tabKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>, value: Tab) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const tabs: readonly Tab[] = admin ? ['search', 'sources'] : ['search'];
    const current = tabs.indexOf(value);
    const next =
      event.key === 'Home'
        ? tabs[0]
        : event.key === 'End'
          ? tabs[tabs.length - 1]
          : tabs[(current + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
    if (!next) return;
    event.preventDefault();
    changeTab(next);
    document.getElementById(`${id}-tab-${next}`)?.focus();
  }

  function selectSource(sourceId: string) {
    if (sourceId === selectedId && detail !== null) return;
    detailSeq.current += 1;
    setSelectedId(sourceId);
    setSelectedVersionId(null);
    setDetail(null);
    setDetailError('');
    setNotice(null);
    void openDetail(sourceId);
  }

  async function publish(version: KnowledgeVersionSummary) {
    setPublishingId(version.id);
    setDetailError('');
    setNotice(null);
    try {
      const updated = await api.knowledgePublish(version.id);
      detailSeq.current += 1;
      setDetail(updated);
      setSelectedId(updated.id);
      setSelectedVersionId(updated.selectedVersionId ?? null);
      setNotice({ kind: 'published', version: version.version });
      await loadSources();
    } catch (error) {
      setDetailError(message(error));
    } finally {
      setPublishingId(null);
    }
  }

  const runSearch = useCallback(
    async (value: string, kindValue: KindFilter) => {
      const trimmed = value.trim();
      if (!trimmed) return;
      const seq = ++searchSeq.current;
      setSearching(true);
      setSearchError('');
      try {
        const result = await api.knowledgeSearch({
          query: trimmed,
          limit: 10,
          project,
          ...(kindValue === 'all' ? {} : { kind: kindValue }),
        });
        if (seq !== searchSeq.current) return;
        setResults(result);
      } catch (error) {
        if (seq === searchSeq.current) setSearchError(message(error));
      } finally {
        if (seq === searchSeq.current) setSearching(false);
      }
    },
    [project],
  );

  function clearSearch() {
    searchSeq.current += 1;
    setQuery('');
    setResults(null);
    setSearchError('');
    setSearching(false);
    document.getElementById(`${id}-query`)?.focus();
  }

  function importedNext(next: KnowledgeSourceDetail, publishNow: boolean) {
    const version =
      next.versions.find((item) => item.id === next.selectedVersionId)?.version ??
      next.latestVersion?.version;
    detailSeq.current += 1;
    setTab('sources');
    setImportTarget(null);
    setSelectedId(next.id);
    setSelectedVersionId(next.selectedVersionId ?? null);
    setDetail(next);
    setDetailError('');
    if (version !== undefined) setNotice({ kind: 'imported', version, published: publishNow });
    void loadSources();
  }

  const normalizedFilter = filter.trim().toLowerCase();
  const visibleSources = (sources ?? []).filter((source) =>
    [source.title, projectLabel(source.project), source.latestVersion?.originalName ?? '']
      .join(' ')
      .toLowerCase()
      .includes(normalizedFilter),
  );
  const selectedVersion =
    detail?.versions.find((version) => version.id === selectedVersionId) ??
    detail?.publishedVersion ??
    detail?.latestVersion;

  const noticeText =
    notice === null
      ? ''
      : notice.kind === 'published'
        ? t('knowledge.notice.published', { version: notice.version })
        : notice.published
          ? t('knowledge.notice.importedPublished', { version: notice.version })
          : t('knowledge.notice.importedDraft', { version: notice.version });

  return (
    <Modal
      title={t('knowledge.title')}
      description={t('knowledge.description')}
      embedded={embedded}
      onClose={onClose}
    >
      <div className="@container flex min-h-0 flex-1 flex-col">
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-hairline bg-background-secondary px-8 py-4 max-[680px]:px-5">
          <div
            className="flex items-center gap-1"
            role="tablist"
            aria-label={t('knowledge.tabsLabel')}
          >
            {(admin ? (['search', 'sources'] as const) : (['search'] as const)).map((value) => (
              <button
                key={value}
                id={`${id}-tab-${value}`}
                type="button"
                role="tab"
                aria-selected={tab === value}
                aria-controls={`${id}-panel`}
                tabIndex={tab === value ? 0 : -1}
                className={cn(
                  'inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-caption font-medium',
                  'transition-[background-color,color] duration-150 ease-standard',
                  tab === value
                    ? 'bg-surface-secondary text-foreground'
                    : 'text-muted hover:bg-surface-secondary/60 hover:text-foreground',
                )}
                onClick={() => changeTab(value)}
                onKeyDown={(event) => tabKeyDown(event, value)}
              >
                {value === 'search' ? (
                  <Search size={14} aria-hidden="true" />
                ) : (
                  <BookOpen size={14} aria-hidden="true" />
                )}
                {value === 'search' ? t('knowledge.tabs.search') : t('knowledge.tabs.sources')}
              </button>
            ))}
          </div>
          {admin ? null : (
            <p className="text-caption leading-relaxed text-muted">{t('knowledge.readonly')}</p>
          )}
        </div>

        {noticeText ? (
          <div
            role="status"
            className="flex shrink-0 items-center gap-2 border-b border-hairline bg-success-soft px-8 py-2.5 text-caption leading-relaxed text-success-soft-foreground max-[680px]:px-5"
          >
            <Check size={14} aria-hidden="true" />
            {noticeText}
          </div>
        ) : null}

        <div
          id={`${id}-panel`}
          role="tabpanel"
          aria-labelledby={`${id}-tab-${tab}`}
          aria-busy={tab === 'search' ? searching : sourcesLoading || detailLoading}
          className="flex min-h-0 flex-1 flex-col"
        >
          {tab === 'search' ? (
            <div className="min-h-0 flex-1 overflow-y-auto px-8 py-6 max-[680px]:px-5">
              <div className="mx-auto flex max-w-[960px] flex-col gap-5">
                <form
                  className="flex flex-col gap-2"
                  aria-label={t('knowledge.search.label')}
                  onSubmit={(event) => {
                    event.preventDefault();
                    void runSearch(query, kind);
                  }}
                >
                  <div className="flex flex-wrap items-end gap-3">
                    <div className="min-w-[220px] flex-1">
                      <label
                        htmlFor={`${id}-query`}
                        className="mb-1.5 block text-caption font-medium text-foreground/75"
                      >
                        {t('knowledge.search.label')}
                      </label>
                      <div className="flex h-11 items-center gap-2 rounded-xl border border-field-border bg-field-background px-3.5 transition-colors duration-150 ease-standard focus-within:border-field-border-focus focus-within:ring-2 focus-within:ring-focus/20">
                        <Search size={16} className="shrink-0 text-muted" aria-hidden="true" />
                        <input
                          id={`${id}-query`}
                          name="q"
                          type="search"
                          enterKeyHint="search"
                          autoComplete="off"
                          spellCheck={false}
                          className="h-full min-w-0 flex-1 border-0 bg-transparent p-0 text-label text-foreground outline-none placeholder:text-field-placeholder"
                          placeholder={t('knowledge.search.placeholder')}
                          value={query}
                          onChange={(event) => setQuery(event.target.value)}
                        />
                        {query ? (
                          <IconButton
                            size="xs"
                            aria-label={t('knowledge.search.clear')}
                            onPress={clearSearch}
                          >
                            <X size={14} />
                          </IconButton>
                        ) : null}
                      </div>
                    </div>
                    <div className="w-40 max-[560px]:w-full">
                      <label
                        htmlFor={`${id}-kind`}
                        className="mb-1.5 block text-caption font-medium text-foreground/75"
                      >
                        {t('knowledge.search.kindLabel')}
                      </label>
                      <Select<KindFilter>
                        id={`${id}-kind`}
                        aria-label={t('knowledge.search.kindLabel')}
                        value={kind}
                        onChange={setKind}
                        options={[
                          { value: 'all', label: t('knowledge.kinds.all') },
                          ...KNOWLEDGE_KINDS.map((value) => ({
                            value,
                            label: t(`knowledge.kinds.${value}`),
                          })),
                        ]}
                      />
                    </div>
                    <Button
                      type="submit"
                      variant="ink"
                      size="lg"
                      className="max-[560px]:w-full"
                      isDisabled={!query.trim() || searching}
                    >
                      {searching ? (
                        <LoaderCircle size={15} className="animate-spin" aria-hidden="true" />
                      ) : (
                        <Search size={15} aria-hidden="true" />
                      )}
                      {searching ? t('knowledge.search.submitting') : t('knowledge.search.submit')}
                    </Button>
                  </div>
                  <p className="text-caption leading-relaxed text-muted">
                    {t('knowledge.search.scope', { project: projectLabel(project) })}
                  </p>
                </form>

                {searchError ? (
                  <div
                    role="alert"
                    className="flex flex-wrap items-center gap-3 rounded-lg border border-danger/25 bg-danger-soft px-3 py-2"
                  >
                    <p className="min-w-0 flex-1 text-caption leading-relaxed text-danger-soft-foreground">
                      {t('knowledge.search.error', { error: searchError })}
                    </p>
                    <Button
                      variant="outline"
                      size="sm"
                      isDisabled={searching}
                      onPress={() => void runSearch(query, kind)}
                    >
                      <RotateCw size={13} aria-hidden="true" />
                      {t('knowledge.sources.retry')}
                    </Button>
                  </div>
                ) : null}

                {searching ? (
                  <p
                    role="status"
                    className="flex items-center gap-2 text-caption leading-relaxed text-muted"
                  >
                    <LoaderCircle size={14} className="animate-spin" aria-hidden="true" />
                    {t('knowledge.search.submitting')}
                  </p>
                ) : null}

                {results && !searchError ? (
                  <>
                    <div className="flex items-baseline justify-between gap-4">
                      <h3 className="min-w-0 truncate text-caption font-medium text-muted">
                        {t('knowledge.search.resultsHeading', { query: results.query })}
                      </h3>
                      <span className="shrink-0 text-micro tabular-nums text-muted">
                        {t('knowledge.search.resultsCount', { count: results.hits.length })}
                      </span>
                    </div>
                    {results.hits.length === 0 ? (
                      <div className="flex flex-col items-center justify-center rounded-2xl border border-hairline bg-background-secondary px-6 py-12 text-center">
                        <Search
                          size={22}
                          strokeWidth={1.5}
                          className="text-muted"
                          aria-hidden="true"
                        />
                        <h4 className="mt-3 text-label font-medium text-foreground">
                          {t('knowledge.search.noResultsTitle')}
                        </h4>
                        <p className="mt-1 max-w-md text-caption leading-relaxed text-muted">
                          {t('knowledge.search.noResultsBody')}
                        </p>
                      </div>
                    ) : (
                      <div className="flex flex-col gap-3">
                        {results.hits.map((hit) => (
                          <SearchHitCard
                            key={hit.entryId}
                            hit={hit}
                            projectName={projectLabel(hit.project)}
                          />
                        ))}
                      </div>
                    )}
                  </>
                ) : !searching && !searchError ? (
                  <div className="mx-auto flex max-w-[720px] flex-col items-center justify-center rounded-2xl border border-hairline bg-background-secondary px-7 py-14 text-center">
                    <span className="grid size-12 place-items-center rounded-xl border border-hairline bg-surface-secondary text-muted">
                      <BookOpen size={22} strokeWidth={1.5} aria-hidden="true" />
                    </span>
                    <h3 className="mt-4 max-w-md text-title font-medium tracking-[-0.01em] text-foreground">
                      {t('knowledge.search.emptyTitle')}
                    </h3>
                    <p className="mt-1.5 max-w-md text-caption leading-relaxed text-muted">
                      {t('knowledge.search.emptyBody')}
                    </p>
                    <div className="mt-5 flex flex-wrap items-center justify-center gap-1.5">
                      <span className="text-micro text-muted">
                        {t('knowledge.search.exampleQueries')}
                      </span>
                      {EXAMPLE_QUERIES.map((example) => (
                        <button
                          key={example}
                          type="button"
                          className="inline-flex h-7 items-center rounded-md border border-hairline px-2.5 text-caption text-muted transition-colors duration-150 ease-standard hover:border-hairline-strong hover:bg-surface-secondary hover:text-foreground"
                          onClick={() => {
                            setQuery(example);
                            void runSearch(example, kind);
                          }}
                        >
                          {example}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="grid min-h-0 flex-1 grid-cols-[minmax(230px,300px)_minmax(0,1fr)] @max-[760px]:grid-cols-1 @max-[760px]:grid-rows-[auto_minmax(0,1fr)]">
              <section
                aria-label={t('knowledge.sources.heading')}
                className="flex min-h-0 max-h-64 flex-col gap-3 overflow-y-auto border-b border-hairline p-4 @min-[760px]:max-h-none @min-[760px]:border-b-0 @min-[760px]:border-r"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-label font-medium text-foreground">
                    {t('knowledge.sources.heading')}
                    {sources !== null ? (
                      <span className="ml-2 text-micro font-normal tabular-nums text-muted">
                        {t('knowledge.sources.count', { count: sources.length })}
                      </span>
                    ) : null}
                  </h3>
                  <Button
                    variant="outline"
                    size="xs"
                    icon={<Plus size={13} aria-hidden="true" />}
                    onPress={() => setImportTarget({})}
                  >
                    {t('knowledge.sources.import')}
                  </Button>
                </div>
                <div className="flex h-9 items-center gap-2 rounded-lg border border-field-border bg-field-background px-2.5 transition-colors duration-150 ease-standard focus-within:border-field-border-focus focus-within:ring-2 focus-within:ring-focus/20">
                  <Search size={14} className="shrink-0 text-muted" aria-hidden="true" />
                  <input
                    type="search"
                    aria-label={t('knowledge.sources.filterLabel')}
                    placeholder={t('knowledge.sources.filterPlaceholder')}
                    className="h-full min-w-0 flex-1 border-0 bg-transparent p-0 text-caption text-foreground outline-none placeholder:text-field-placeholder"
                    value={filter}
                    onChange={(event) => setFilter(event.target.value)}
                  />
                </div>
                {sourcesError ? (
                  <div
                    role="alert"
                    className="flex flex-col gap-2 rounded-lg border border-danger/25 bg-danger-soft px-3 py-2"
                  >
                    <p className="text-caption leading-relaxed text-danger-soft-foreground">
                      {t('knowledge.sources.error', { error: sourcesError })}
                    </p>
                    <Button
                      variant="outline"
                      size="sm"
                      className="self-start"
                      isDisabled={sourcesLoading}
                      onPress={() => void loadSources()}
                    >
                      <RotateCw size={13} aria-hidden="true" />
                      {t('knowledge.sources.retry')}
                    </Button>
                  </div>
                ) : null}
                {sourcesLoading && sources === null ? (
                  <p
                    role="status"
                    className="flex items-center gap-2 px-1 py-2 text-caption text-muted"
                  >
                    <LoaderCircle size={14} className="animate-spin" aria-hidden="true" />
                    {t('knowledge.sources.loading')}
                  </p>
                ) : sources !== null && sources.length === 0 ? (
                  <div className="flex flex-col items-center px-3 py-8 text-center">
                    <Clock size={22} strokeWidth={1.5} className="text-muted" aria-hidden="true" />
                    <h4 className="mt-3 text-label font-medium text-foreground">
                      {t('knowledge.sources.emptyTitle')}
                    </h4>
                    <p className="mt-1 text-caption leading-relaxed text-muted">
                      {t('knowledge.sources.emptyBody')}
                    </p>
                    <Button
                      variant="outline"
                      size="sm"
                      className="mt-4"
                      icon={<Plus size={13} aria-hidden="true" />}
                      onPress={() => setImportTarget({})}
                    >
                      {t('knowledge.sources.import')}
                    </Button>
                  </div>
                ) : sources !== null && visibleSources.length === 0 ? (
                  <div className="flex flex-col items-center px-3 py-8 text-center">
                    <h4 className="text-label font-medium text-foreground">
                      {t('knowledge.sources.emptyFilteredTitle')}
                    </h4>
                    <p className="mt-1 text-caption leading-relaxed text-muted">
                      {t('knowledge.sources.emptyFilteredBody')}
                    </p>
                  </div>
                ) : (
                  <ul className="flex flex-col gap-1">
                    {visibleSources.map((source) => (
                      <li key={source.id}>
                        <button
                          type="button"
                          aria-current={selectedId === source.id ? 'true' : undefined}
                          className={cn(
                            'flex w-full flex-col gap-1 rounded-lg border px-3 py-2.5 text-left transition-colors duration-150 ease-standard',
                            selectedId === source.id
                              ? 'border-hairline-strong bg-surface-tertiary'
                              : 'border-transparent hover:bg-surface-secondary',
                          )}
                          onClick={() => selectSource(source.id)}
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <FileText
                              size={14}
                              className="shrink-0 text-muted"
                              aria-hidden="true"
                            />
                            <span className="min-w-0 flex-1 truncate text-label font-medium text-foreground">
                              {source.title}
                            </span>
                          </span>
                          <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 pl-[22px] text-micro text-muted">
                            <span className="rounded-xs border border-hairline px-1.5 py-px">
                              {projectLabel(source.project)}
                            </span>
                            {source.publishedVersion ? (
                              <span className="text-success-soft-foreground">
                                {t('knowledge.sources.publishedVersion', {
                                  version: source.publishedVersion.version,
                                })}
                              </span>
                            ) : (
                              <span>{t('knowledge.sources.unpublished')}</span>
                            )}
                            <span>
                              ·{' '}
                              {t('knowledge.sources.versionCount', {
                                count: source.versions.length,
                              })}
                            </span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section
                aria-label={detail?.title ?? t('knowledge.sources.heading')}
                className="min-h-0 overflow-y-auto p-6 max-[680px]:p-5"
              >
                {!selectedId ? (
                  <div className="flex h-full min-h-56 flex-col items-center justify-center px-4 text-center">
                    <span className="grid size-11 place-items-center rounded-xl border border-hairline bg-surface-secondary text-muted">
                      <BookOpen size={20} strokeWidth={1.5} aria-hidden="true" />
                    </span>
                    <h4 className="mt-3 text-label font-medium text-foreground">
                      {t('knowledge.sources.pickTitle')}
                    </h4>
                    <p className="mt-1 max-w-sm text-caption leading-relaxed text-muted">
                      {t('knowledge.sources.pickBody')}
                    </p>
                  </div>
                ) : detailError && !detail ? (
                  <div
                    role="alert"
                    className="flex flex-col items-start gap-3 rounded-lg border border-danger/25 bg-danger-soft px-3 py-2.5"
                  >
                    <p className="text-caption leading-relaxed text-danger-soft-foreground">
                      {t('knowledge.sources.detailError', { error: detailError })}
                    </p>
                    <Button
                      variant="outline"
                      size="sm"
                      onPress={() => void openDetail(selectedId, selectedVersionId ?? undefined)}
                    >
                      <RotateCw size={13} aria-hidden="true" />
                      {t('knowledge.sources.loadVersionsRetry')}
                    </Button>
                  </div>
                ) : detailLoading && !detail ? (
                  <p
                    role="status"
                    className="flex items-center justify-center gap-2 px-4 py-14 text-caption text-muted"
                  >
                    <LoaderCircle size={14} className="animate-spin" aria-hidden="true" />
                    {t('knowledge.sources.detailLoading')}
                  </p>
                ) : detail ? (
                  <div className="flex flex-col gap-5">
                    <header className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="break-words text-section font-semibold tracking-[-0.01em] text-foreground">
                          {detail.title}
                        </h3>
                        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-muted">
                          <span className="rounded-xs border border-hairline px-1.5 py-0.5 text-micro">
                            {projectLabel(detail.project)}
                          </span>
                          {detail.publishedVersion ? (
                            <span>
                              {t('knowledge.sources.publishedVersion', {
                                version: detail.publishedVersion.version,
                              })}
                            </span>
                          ) : (
                            <span>{t('knowledge.sources.unpublished')}</span>
                          )}
                          <span>
                            ·{' '}
                            {t('knowledge.sources.updatedAt', {
                              date: formatDate(detail.updatedAt, i18n.language),
                            })}
                          </span>
                        </p>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        icon={<Upload size={14} aria-hidden="true" />}
                        onPress={() =>
                          setImportTarget({ sourceId: detail.id, title: detail.title })
                        }
                      >
                        {t('knowledge.sources.importVersion')}
                      </Button>
                    </header>

                    <div>
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <h4 className="text-caption font-medium text-muted">
                          {t('knowledge.sources.versions')}
                        </h4>
                        {detailLoading ? (
                          <LoaderCircle
                            size={14}
                            className="animate-spin text-muted"
                            aria-label={t('knowledge.sources.detailLoading')}
                          />
                        ) : null}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {detail.versions.map((version) => (
                          <button
                            key={version.id}
                            type="button"
                            aria-pressed={selectedVersion?.id === version.id}
                            disabled={publishingId !== null}
                            className={cn(
                              'flex items-center gap-2 rounded-lg border px-3 py-1.5 text-caption transition-colors duration-150 ease-standard disabled:opacity-50',
                              selectedVersion?.id === version.id
                                ? 'border-accent/40 bg-accent-soft text-foreground'
                                : 'border-hairline text-foreground/80 hover:bg-surface-secondary',
                            )}
                            onClick={() => void openDetail(detail.id, version.id)}
                          >
                            <span className="font-medium tabular-nums">v{version.version}</span>
                            <StatusBadge status={version.status} />
                          </button>
                        ))}
                      </div>
                    </div>

                    {selectedVersion ? (
                      <section className="flex flex-col gap-2 rounded-xl border border-hairline bg-background-secondary p-4">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0">
                            <h4 className="text-label font-medium text-foreground">
                              v{selectedVersion.version} · {selectedVersion.originalName}
                            </h4>
                            <p className="mt-1 break-words text-micro leading-relaxed text-muted">
                              {t('knowledge.sources.versionMeta', {
                                file: selectedVersion.originalName,
                                date: formatDate(selectedVersion.createdAt, i18n.language),
                                author: selectedVersion.createdBy,
                              })}
                            </p>
                            {selectedVersion.note ? (
                              <p className="mt-1 break-words text-caption leading-relaxed text-foreground/80">
                                {t('knowledge.sources.versionNote', { note: selectedVersion.note })}
                              </p>
                            ) : null}
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            {selectedVersion.status === 'published' ? (
                              <span className="inline-flex items-center gap-1.5 text-caption text-success-soft-foreground">
                                <Check size={14} aria-hidden="true" />
                                {t('knowledge.status.published')}
                              </span>
                            ) : (
                              <Button
                                variant="ink"
                                size="sm"
                                isDisabled={publishingId !== null}
                                onPress={() => void publish(selectedVersion)}
                              >
                                {publishingId === selectedVersion.id ? (
                                  <LoaderCircle
                                    size={14}
                                    className="animate-spin"
                                    aria-hidden="true"
                                  />
                                ) : selectedVersion.status === 'superseded' ? (
                                  <History size={14} aria-hidden="true" />
                                ) : (
                                  <Check size={14} aria-hidden="true" />
                                )}
                                {publishingId === selectedVersion.id
                                  ? t('knowledge.sources.publishing')
                                  : selectedVersion.status === 'superseded'
                                    ? t('knowledge.sources.publishRollback')
                                    : t('knowledge.sources.publish')}
                              </Button>
                            )}
                          </div>
                        </div>
                        {selectedVersion.status === 'published' ? (
                          <p className="text-caption leading-relaxed text-muted">
                            {t('knowledge.sources.publishedHint')}
                          </p>
                        ) : null}
                        {detailError ? (
                          <p
                            role="alert"
                            className="rounded-lg border border-danger/25 bg-danger-soft px-3 py-2 text-caption leading-relaxed text-danger-soft-foreground"
                          >
                            {detailError}
                          </p>
                        ) : null}
                      </section>
                    ) : null}

                    <div>
                      <div className="mb-3 flex items-baseline justify-between gap-2">
                        <h4 className="text-caption font-medium text-muted">
                          {t('knowledge.sources.entriesHeading')}
                        </h4>
                        <span className="text-micro tabular-nums text-muted">
                          {t('knowledge.sources.entriesCount', {
                            count: detail.entries.length,
                          })}
                        </span>
                      </div>
                      {detail.entries.length === 0 ? (
                        <p className="text-caption leading-relaxed text-muted">
                          {t('knowledge.sources.entriesEmpty')}
                        </p>
                      ) : (
                        <div className="flex flex-col gap-3">
                          {detail.entries.map((entry) => (
                            <EntryCard key={entry.id} entry={entry} />
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                ) : null}
              </section>
            </div>
          )}
        </div>
      </div>

      {importTarget ? (
        <ImportDialog
          target={importTarget}
          projects={projects}
          onClose={() => setImportTarget(null)}
          onImported={importedNext}
        />
      ) : null}
    </Modal>
  );
}

function StatusBadge({ status }: { status: KnowledgeVersionStatus }) {
  const { t } = useTranslation();
  return (
    <span
      className={cn(
        'inline-flex h-5 items-center rounded-xs px-1.5 text-micro font-medium',
        status === 'published'
          ? 'bg-success-soft text-success-soft-foreground'
          : status === 'draft'
            ? 'bg-warning-soft text-warning-soft-foreground'
            : 'bg-default text-muted',
      )}
    >
      {t(`knowledge.status.${status}`)}
    </span>
  );
}

function EntryCard({ entry }: { entry: KnowledgeEntry }) {
  const { t } = useTranslation();
  return (
    <article className="rounded-xl border border-hairline bg-surface p-4">
      <header className="flex flex-wrap items-center gap-2">
        <span className="rounded-xs bg-accent-soft px-1.5 py-0.5 font-mono text-micro font-medium text-accent-soft-foreground">
          {entry.code}
        </span>
        <h5 className="min-w-0 flex-1 break-words text-label font-medium text-foreground">
          {entry.title}
        </h5>
        <span className="rounded-xs border border-hairline px-1.5 py-0.5 text-micro text-muted">
          {t(`knowledge.kinds.${entry.kind}`)}
        </span>
      </header>
      <p className="mt-2 whitespace-pre-wrap break-words text-caption leading-relaxed text-foreground/85">
        {entry.content}
      </p>
      {entry.sourcePage !== undefined ? (
        <p className="mt-2 text-micro text-muted">
          {t('knowledge.sources.page', { page: entry.sourcePage })}
        </p>
      ) : null}
    </article>
  );
}

function SearchHitCard({ hit, projectName }: { hit: KnowledgeSearchHit; projectName: string }) {
  const { t } = useTranslation();
  return (
    <article className="rounded-xl border border-hairline-strong bg-surface p-5">
      <header className="flex flex-wrap items-center gap-2">
        <span className="rounded-xs bg-accent-soft px-1.5 py-0.5 font-mono text-micro font-medium text-accent-soft-foreground">
          {hit.code}
        </span>
        <span className="rounded-xs border border-hairline px-1.5 py-0.5 text-micro tabular-nums text-muted">
          v{hit.version}
        </span>
        <h4 className="min-w-0 flex-1 break-words text-label font-medium text-foreground">
          {hit.title}
        </h4>
        <span className="rounded-xs border border-hairline px-1.5 py-0.5 text-micro text-muted">
          {t(`knowledge.kinds.${hit.kind}`)}
        </span>
      </header>
      <p className="mt-2 whitespace-pre-wrap break-words text-caption leading-relaxed text-foreground/85">
        {hit.content}
      </p>
      <footer className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-micro text-muted">
        <span>{hit.sourceTitle}</span>
        <span className="rounded-xs border border-hairline px-1.5 py-px">{projectName}</span>
        {hit.sourcePage !== undefined ? (
          <span>{t('knowledge.sources.page', { page: hit.sourcePage })}</span>
        ) : null}
      </footer>
    </article>
  );
}

function ImportDialog({
  target,
  projects,
  onClose,
  onImported,
}: {
  target: ImportTarget;
  projects: readonly ProjectInfo[];
  onClose: () => void;
  onImported: (detail: KnowledgeSourceDetail, published: boolean) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [scope, setScope] = useState(GLOBAL_SCOPE);
  const [note, setNote] = useState('');
  const [publish, setPublish] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const projectOptions = [
    { value: GLOBAL_SCOPE, label: t('knowledge.import.projectGlobal') },
    ...projects.map((project) => ({
      value: project.slug,
      label:
        project.slug === 'default' && (project.name === '默认项目' || project.name === 'default')
          ? t('nav.defaultProject')
          : project.name,
    })),
  ];

  async function submit() {
    if (busy) return;
    if (!file) {
      setError(t('knowledge.import.fileRequired'));
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setError(t('knowledge.import.fileTooLarge'));
      return;
    }
    setBusy(true);
    setError('');
    let content: string;
    try {
      content = encodeBase64(new Uint8Array(await file.arrayBuffer()));
    } catch (reason) {
      setError(t('knowledge.import.readError', { error: message(reason) }));
      setBusy(false);
      return;
    }
    try {
      const detail = await api.knowledgeImport({
        name: file.name,
        content,
        ...(target.sourceId === undefined
          ? {
              ...(title.trim() ? { title: title.trim() } : {}),
              ...(scope === GLOBAL_SCOPE ? {} : { project: scope }),
            }
          : { sourceId: target.sourceId }),
        ...(note.trim() ? { note: note.trim() } : {}),
        publish,
      });
      onImported(detail, publish);
    } catch (reason) {
      setError(t('knowledge.import.submitError', { error: message(reason) }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={
        target.sourceId === undefined
          ? t('knowledge.import.title')
          : t('knowledge.import.versionTitle', { title: target.title ?? '' })
      }
      className="w-[min(640px,calc(100vw-40px))]"
      onClose={busy ? () => undefined : onClose}
    >
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          <p className="text-caption leading-relaxed text-muted">
            {target.sourceId === undefined
              ? t('knowledge.import.description')
              : t('knowledge.import.versionDescription')}
          </p>
          <div className="mt-5 flex flex-col gap-4">
            <div>
              <label
                htmlFor={`${id}-file`}
                className="mb-1.5 block text-label font-medium text-foreground"
              >
                {t('knowledge.import.fileLabel')}
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  isDisabled={busy}
                  icon={<Upload size={14} aria-hidden="true" />}
                  onPress={() => input.current?.click()}
                >
                  {file ? t('knowledge.import.changeFile') : t('knowledge.import.chooseFile')}
                </Button>
                <span className="min-w-0 flex-1 truncate text-caption text-muted">
                  {file
                    ? `${file.name} · ${Math.max(1, Math.ceil(file.size / 1024))} KB`
                    : t('knowledge.import.noFile')}
                </span>
                <input
                  ref={input}
                  id={`${id}-file`}
                  type="file"
                  accept={ACCEPTED_FILES}
                  className="sr-only"
                  aria-describedby={`${id}-file-hint`}
                  onChange={(event) => {
                    setFile(event.target.files?.[0] ?? null);
                    setError('');
                  }}
                />
              </div>
              <p id={`${id}-file-hint`} className="mt-1.5 text-caption leading-relaxed text-muted">
                {t('knowledge.import.fileHint')}
              </p>
            </div>

            {target.sourceId === undefined ? (
              <>
                <div>
                  <label
                    htmlFor={`${id}-title`}
                    className="mb-1.5 block text-label font-medium text-foreground"
                  >
                    {t('knowledge.import.titleLabel')}
                  </label>
                  <input
                    id={`${id}-title`}
                    maxLength={200}
                    value={title}
                    placeholder={t('knowledge.import.titlePlaceholder')}
                    className={controlClass}
                    onChange={(event) => setTitle(event.target.value)}
                  />
                </div>
                <div>
                  <label
                    htmlFor={`${id}-project`}
                    className="mb-1.5 block text-label font-medium text-foreground"
                  >
                    {t('knowledge.import.projectLabel')}
                  </label>
                  <Select
                    id={`${id}-project`}
                    aria-label={t('knowledge.import.projectLabel')}
                    value={scope}
                    onChange={setScope}
                    options={projectOptions}
                  />
                </div>
              </>
            ) : null}

            <div>
              <label
                htmlFor={`${id}-note`}
                className="mb-1.5 block text-label font-medium text-foreground"
              >
                {t('knowledge.import.noteLabel')}
              </label>
              <textarea
                id={`${id}-note`}
                rows={2}
                maxLength={500}
                value={note}
                placeholder={t('knowledge.import.notePlaceholder')}
                className={cn(controlClass, 'min-h-20 resize-y py-2.5 leading-relaxed')}
                onChange={(event) => setNote(event.target.value)}
              />
            </div>

            <Checkbox
              isSelected={publish}
              isDisabled={busy}
              onChange={(selected) => setPublish(selected)}
              className="rounded-lg py-1"
            >
              <Checkbox.Content className="items-start gap-3">
                <Checkbox.Control>
                  <Checkbox.Indicator />
                </Checkbox.Control>
                <span>
                  <span className="block text-label text-foreground">
                    {t('knowledge.import.publishLabel')}
                  </span>
                  <span className="mt-0.5 block text-caption leading-relaxed text-muted">
                    {t('knowledge.import.publishHint')}
                  </span>
                </span>
              </Checkbox.Content>
            </Checkbox>

            {error ? (
              <p
                role="alert"
                className="rounded-lg border border-danger/25 bg-danger-soft px-3 py-2 text-caption leading-relaxed text-danger-soft-foreground"
              >
                {error}
              </p>
            ) : null}
          </div>
        </div>
        <footer className="flex shrink-0 justify-end gap-2 border-t border-hairline px-6 py-4">
          <Button type="button" variant="ghost" size="sm" isDisabled={busy} onPress={onClose}>
            {t('knowledge.import.cancel')}
          </Button>
          <Button type="submit" variant="ink" size="sm" isDisabled={busy || !file}>
            {busy ? (
              <LoaderCircle size={14} className="animate-spin" aria-hidden="true" />
            ) : (
              <Upload size={14} aria-hidden="true" />
            )}
            {busy ? t('knowledge.import.submitting') : t('knowledge.import.submit')}
          </Button>
        </footer>
      </form>
    </Modal>
  );
}
