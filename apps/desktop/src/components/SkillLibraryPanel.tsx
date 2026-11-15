import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  Check,
  ExternalLink,
  Package,
  RotateCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useSkillLibrary } from '../useSkillLibrary';
import { Modal } from './Overlay';
import { skillTitle } from './SkillPicker';

const origins = [
  { value: 'all', label: '全部来源' },
  { value: 'builtin', label: '内置' },
  { value: 'marketplace', label: '社区安装' },
  { value: 'local', label: '本地目录' },
] as const;

function originTitle(origin: string) {
  return origins.find((item) => item.value === origin)?.label ?? origin;
}

export function SkillLibraryPanel({
  onClose,
  onChanged,
}: {
  onClose: () => void;
  onChanged: () => void;
}) {
  const { state, library } = useSkillLibrary(onChanged);
  const { tab, query, results, pending, inventory, review, mutation, removing } = state;
  const [filter, setFilter] = useState('');
  const [origin, setOrigin] = useState<(typeof origins)[number]['value']>('all');
  const search = useRef<HTMLInputElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const sourceTitle = useRef<HTMLHeadingElement>(null);
  const focusSearch = useRef(false);
  const id = useId();
  const tabs = ['discover', 'installed'] as const;
  const current = review?.source.skills.find((skill) => skill.name === review.reading);
  const normalized = filter.trim().toLocaleLowerCase();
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
      ? `已安装 ${state.notice.count} 项技能，可在专家或本次任务中选择。`
      : state.notice?.kind === 'removed'
        ? `已卸载 ${skillTitle(state.notice.name)}。`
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

  return (
    <Modal
      title="技能库"
      className="configuration-modal skill-library-modal"
      onClose={onClose}
      initialFocus={search}
    >
      <div className="library-toolbar">
        <div className="library-navigation" role="tablist" aria-label="技能库分类">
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
              {value === 'discover' ? <Search size={15} /> : <BookOpen size={15} />}
              {value === 'discover' ? '发现技能' : '已安装'}
              {value === 'installed' && inventory.loaded ? (
                <span>{inventory.skills.length}</span>
              ) : null}
            </button>
          ))}
        </div>

        {review && tab === 'discover' ? (
          <div className="library-source-heading">
            <button
              type="button"
              className="library-back icon-button"
              disabled={!!mutation}
              aria-label="返回搜索结果"
              onClick={() => {
                focusSearch.current = true;
                library.back();
              }}
            >
              <ArrowLeft size={18} />
            </button>
            <div>
              <h3 ref={sourceTitle} tabIndex={-1}>
                {review.source.source}
              </h3>
              <p>
                {review.source.skills.length} 项技能
                {review.source.commit ? ` · ${review.source.commit.slice(0, 8)}` : ''}
              </p>
            </div>
            {review.source.url ? (
              <button
                type="button"
                className="secondary-button"
                disabled={state.openingSource}
                onClick={() => void library.openSource()}
              >
                <ExternalLink size={14} />
                {state.openingSource ? '正在打开…' : '查看来源'}
              </button>
            ) : null}
          </div>
        ) : (
          <search
            className="library-search-region"
            aria-label={tab === 'discover' ? '发现技能' : '筛选已安装技能'}
          >
            <label className="library-search-label" htmlFor={`${id}-search`}>
              {tab === 'discover' ? '搜索技能或仓库' : '筛选你的技能库'}
            </label>
            <form
              className="library-search"
              method="get"
              aria-label={tab === 'discover' ? '搜索开放技能' : '筛选已安装技能'}
              onSubmit={(event) => {
                event.preventDefault();
                if (tab === 'discover' && !mutation) void library.search();
              }}
            >
              <Search size={18} />
              <input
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
                placeholder={
                  tab === 'discover'
                    ? '例如 animation，或 GitHub 仓库地址'
                    : '按名称、用途或来源筛选'
                }
                value={tab === 'discover' ? query : filter}
                disabled={!!mutation}
                onChange={(event) => {
                  if (tab === 'discover') library.setQuery(event.target.value);
                  else setFilter(event.target.value);
                }}
              />
              {tab === 'discover' ? (
                <button
                  type="submit"
                  className="primary-button"
                  aria-label="搜索技能"
                  disabled={query.trim().length < 2 || !!mutation || !!pending}
                >
                  {pending ? <span className="loading-spinner" /> : <ArrowUpRight size={16} />}
                  <span>搜索</span>
                </button>
              ) : filter ? (
                <button
                  type="button"
                  className="icon-button"
                  aria-label="清除筛选"
                  onClick={() => {
                    setFilter('');
                    search.current?.focus();
                  }}
                >
                  <X size={16} />
                </button>
              ) : null}
            </form>
            <p id={`${id}-search-hint`} className="library-search-hint">
              {tab === 'discover'
                ? '先阅读说明并选择具体技能，再安装到 Rendering。'
                : '已安装技能可在专家团队或本次设计中分配，不会自动启用。'}
            </p>
            {tab === 'installed' ? (
              <fieldset className="library-filters">
                <legend className="sr-only">按技能来源筛选</legend>
                {origins.map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    aria-pressed={origin === item.value}
                    onClick={() => setOrigin(item.value)}
                  >
                    {item.label}
                  </button>
                ))}
              </fieldset>
            ) : null}
          </search>
        )}
      </div>

      <div
        ref={content}
        className="library-content"
        id={`${id}-content`}
        role="tabpanel"
        aria-labelledby={`${id}-tab-${tab}`}
        aria-busy={!!pending || !!mutation || (tab === 'installed' && inventory.loading)}
      >
        {state.readError && tab === 'discover' ? (
          <div className="library-inline-state" role="alert">
            <p>{state.readError}</p>
            <button
              type="button"
              className="secondary-button"
              disabled={!!pending}
              onClick={() => void library.retryRead()}
            >
              <RotateCw size={14} />
              重试
            </button>
          </div>
        ) : null}
        {pending ? (
          <div className="library-loading" role="status">
            <span className="loading-spinner" />
            {pending.kind === 'resolve' ? '正在读取来源与技能说明…' : '正在搜索技能…'}
          </div>
        ) : null}

        {tab === 'discover' && !review ? (
          results ? (
            <>
              <div className="library-section-heading">
                <h3>“{results.query}”的搜索结果</h3>
                <span>{results.skills.length} 项</span>
              </div>
              <div className="library-results">
                {results.skills.map((skill) => {
                  const existing = inventory.skills.find((item) => item.name === skill.name);
                  return (
                    <article className="library-card" key={`${skill.source}/${skill.name}`}>
                      <span className="library-card-icon">
                        <Package size={19} strokeWidth={1.5} />
                      </span>
                      <div className="library-card-copy">
                        <h4>{skillTitle(skill.name)}</h4>
                        <p className="library-source-name">{skill.source}</p>
                        <span className="library-card-meta">
                          {new Intl.NumberFormat('zh-CN', { notation: 'compact' }).format(
                            skill.installs,
                          )}{' '}
                          次安装
                          {existing ? (
                            <span className="library-origin">
                              {existing.source === skill.source ? '已安装' : '已有同名技能'}
                            </span>
                          ) : null}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="secondary-button library-detail-button"
                        disabled={!!mutation || !!pending}
                        aria-label={`查看 ${skillTitle(skill.name)} 的说明与安装选项`}
                        onClick={() => void library.resolve(skill.source, skill.name)}
                      >
                        查看
                        <ArrowUpRight size={14} />
                      </button>
                    </article>
                  );
                })}
              </div>
              {!results.skills.length ? (
                <div className="library-empty">
                  <Search size={26} strokeWidth={1.5} />
                  <h3>没有找到匹配技能</h3>
                  <p>试试更短的关键词，或直接粘贴 GitHub 仓库地址。</p>
                </div>
              ) : null}
            </>
          ) : !pending && !state.readError ? (
            <div className="library-empty library-intro">
              <span className="library-symbol">
                <BookOpen size={26} strokeWidth={1.5} />
              </span>
              <h3>为团队，补上一项专长。</h3>
              <p>找一种方法、一项工具，或一个新的创作方向。</p>
              <div className="library-suggestions">
                {['design', 'animation', 'react', 'accessibility'].map((value) => (
                  <button
                    type="button"
                    key={value}
                    disabled={!!mutation}
                    onClick={() => void library.search(value)}
                  >
                    {value}
                    <ArrowUpRight size={12} />
                  </button>
                ))}
              </div>
            </div>
          ) : null
        ) : tab === 'discover' && review ? (
          <>
            {needsRefresh ? (
              <div className="library-inline-state" role="status">
                <p>
                  {review.expired
                    ? '来源预览已过期，重新读取后可继续安装。'
                    : '上次安装未完成，请重新读取来源并确认实际状态。'}
                </p>
                <button
                  type="button"
                  className="secondary-button"
                  disabled={!!pending || !!mutation}
                  onClick={() => void library.refreshSource()}
                >
                  <RotateCw size={14} />
                  重新读取
                </button>
              </div>
            ) : null}
            <div className="library-review-caption">
              <p>勾选需要的技能，点击名称阅读完整说明。</p>
              <span>已选 {selectedCount} 项</span>
            </div>
            <div className="library-review-layout">
              <section className="library-source-list" aria-label="来源中的技能">
                {review.source.skills.map((skill, index) => (
                  <div
                    key={skill.path}
                    className={`library-source-item ${review.reading === skill.name ? 'is-reading' : ''}`}
                  >
                    <label htmlFor={`${id}-install-${index}`}>
                      <input
                        id={`${id}-install-${index}`}
                        name="skills"
                        value={skill.name}
                        type="checkbox"
                        disabled={!!skill.conflict || !!mutation || !!pending || !!needsRefresh}
                        checked={review.selected.includes(skill.name)}
                        onChange={(event) => library.select(skill.name, event.target.checked)}
                      />
                      <span className="sr-only">安装 {skillTitle(skill.name)}</span>
                    </label>
                    <button
                      type="button"
                      aria-pressed={review.reading === skill.name}
                      onClick={() => library.readSkill(skill.name)}
                    >
                      <strong>{skillTitle(skill.name)}</strong>
                      <small>{skill.description || skill.name}</small>
                      {skill.conflict ? (
                        <span className="library-conflict">{skill.conflict}</span>
                      ) : null}
                    </button>
                  </div>
                ))}
              </section>
              <section className="library-readme" aria-label="技能说明">
                <header>
                  <h4>{current ? skillTitle(current.name) : '选择一项技能'}</h4>
                  <span>SKILL.md</span>
                </header>
                {current?.description ? (
                  <p className="library-readme-description">{current.description}</p>
                ) : null}
                <pre>{current?.readme || '从左侧选择技能，查看来源提供的内容。'}</pre>
              </section>
            </div>
            {review.source.duplicates.length ? (
              <p className="library-review-note">
                来源含有 {review.source.duplicates.length}{' '}
                个重复名称，相关条目不可安装；请先在来源中消除冲突。
              </p>
            ) : null}
          </>
        ) : (
          <>
            <div className="library-section-heading">
              <h3>{filter || origin !== 'all' ? '筛选结果' : '你的技能'}</h3>
              <span>
                {visibleSkills.length} 项{inventory.loading ? ' · 正在刷新' : ''}
              </span>
            </div>
            {inventory.error ? (
              <div className="library-inline-state" role="alert">
                <p>读取技能库失败：{inventory.error}</p>
                <button
                  type="button"
                  className="secondary-button"
                  disabled={inventory.loading || !!mutation}
                  onClick={() => void library.reloadInstalled()}
                >
                  <RotateCw size={14} />
                  重新读取
                </button>
              </div>
            ) : null}
            {!inventory.loaded && inventory.loading ? (
              <div className="library-empty" role="status">
                <span className="loading-spinner" />
                <p>正在读取你的技能库…</p>
              </div>
            ) : null}
            <div className="library-installed-list">
              {visibleSkills.map((skill) => (
                <article key={skill.path}>
                  <span className="library-card-icon">
                    <BookOpen size={18} strokeWidth={1.5} />
                  </span>
                  <div>
                    <h4>
                      {skillTitle(skill.name)}
                      <span className="library-origin">{originTitle(skill.origin)}</span>
                    </h4>
                    <p>{skill.description || skill.name}</p>
                    <small>
                      {skill.source ?? (skill.origin === 'builtin' ? 'Rendering' : skill.path)}
                    </small>
                    {skill.referencedBy.length ? (
                      <small className="library-usage">
                        {skill.referencedBy.map((expert) => expert.label).join('、')}正在使用
                      </small>
                    ) : null}
                    {skill.removeBlockedReason && skill.origin === 'marketplace' ? (
                      <small>{skill.removeBlockedReason}</small>
                    ) : null}
                  </div>
                  {skill.origin === 'marketplace' ? (
                    <button
                      type="button"
                      className="icon-button library-remove"
                      aria-label={`卸载 ${skillTitle(skill.name)}`}
                      title={skill.removeBlockedReason ?? '卸载技能'}
                      disabled={!skill.removable || !!mutation}
                      onClick={() => library.requestRemoval(skill.name)}
                    >
                      {mutation?.kind === 'remove' && mutation.name === skill.name ? (
                        <span className="loading-spinner" />
                      ) : (
                        <Trash2 size={15} />
                      )}
                    </button>
                  ) : null}
                </article>
              ))}
            </div>
            {inventory.loaded && !inventory.error && !visibleSkills.length ? (
              <div className="library-empty">
                <BookOpen size={26} strokeWidth={1.5} />
                <h3>{inventory.skills.length ? '没有匹配的技能' : '技能库还是空的'}</h3>
                <p>
                  {inventory.skills.length
                    ? '更换关键词或来源，已安装的技能仍会保留。'
                    : '从发现页查看说明，选择适合团队的技能。'}
                </p>
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => {
                    if (inventory.skills.length) {
                      setFilter('');
                      setOrigin('all');
                      search.current?.focus();
                    } else changeTab('discover');
                  }}
                >
                  {inventory.skills.length ? '清除筛选' : '发现技能'}
                </button>
              </div>
            ) : null}
          </>
        )}
      </div>

      <footer className="library-footer">
        <div aria-live="polite">
          {state.error ? (
            <span className="form-error">{state.error}</span>
          ) : removing ? (
            <span>卸载“{skillTitle(removing)}”？需要时可从来源重新安装。</span>
          ) : notice ? (
            <span className="settings-notice">
              <Check size={14} />
              {notice}
            </span>
          ) : mutation ? (
            <span>
              {mutation.kind === 'install'
                ? '正在安装，关闭后可在技能库继续查看。'
                : '正在卸载技能…'}
            </span>
          ) : review ? (
            <span>仅安装勾选的 {selectedCount} 项技能，不会自动分配给专家。</span>
          ) : (
            <span>技能保存在 Rendering 技能库，由你决定何时使用。</span>
          )}
        </div>
        {removing ? (
          <>
            <button
              type="button"
              className="secondary-button"
              disabled={!!mutation}
              onClick={library.cancelRemoval}
            >
              取消
            </button>
            <button
              type="button"
              className="primary-button"
              disabled={!!mutation}
              onClick={() => void library.remove()}
            >
              {mutation ? '卸载中…' : '卸载技能'}
            </button>
          </>
        ) : review && tab === 'discover' ? (
          <button
            type="button"
            className="primary-button"
            disabled={!selectedCount || !!mutation || !!pending || !!needsRefresh}
            onClick={() => void library.install()}
          >
            {mutation?.kind === 'install' ? (
              <span className="loading-spinner" />
            ) : (
              <ArrowDownToLine size={15} />
            )}
            {mutation?.kind === 'install' ? '安装中…' : `安装 ${selectedCount} 项`}
          </button>
        ) : (
          <button type="button" className="secondary-button" onClick={onClose}>
            <X size={14} />
            完成
          </button>
        )}
      </footer>
    </Modal>
  );
}
