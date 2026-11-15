import type {
  LibraryInstalledSkill,
  LibraryInstallResponse,
  LibraryListResponse,
  LibraryRemoveResponse,
  LibraryResolvedSource,
  LibrarySearchResponse,
} from '@rendering/backend/contracts';

export type LibraryTab = 'discover' | 'installed';
type ReadRequest = { input: string; name?: string; selection?: readonly string[] };
type PendingRead = ReadRequest & { kind: 'search' | 'resolve'; fromQuery: boolean };
type Review = {
  source: LibraryResolvedSource;
  selected: readonly string[];
  reading: string;
  expired: boolean;
  invalidated: boolean;
};
type Mutation = { kind: 'install' } | { kind: 'remove'; name: string };
type Notice = { kind: 'installed'; count: number } | { kind: 'removed'; name: string };

export interface SkillLibraryState {
  tab: LibraryTab;
  query: string;
  results: LibrarySearchResponse | null;
  pending: PendingRead | null;
  readError: string;
  retry: PendingRead | null;
  inventory: {
    skills: readonly LibraryInstalledSkill[];
    loaded: boolean;
    loading: boolean;
    error: string;
  };
  review: Review | null;
  mutation: Mutation | null;
  removing: string | null;
  error: string;
  notice: Notice | null;
  openingSource: boolean;
}

export interface SkillLibraryApi {
  list(): Promise<LibraryListResponse>;
  search(query: string): Promise<LibrarySearchResponse>;
  resolve(source: string): Promise<LibraryResolvedSource>;
  install(sourceId: string, names: readonly string[]): Promise<LibraryInstallResponse>;
  remove(name: string): Promise<LibraryRemoveResponse>;
  openExternal(url: string): Promise<void>;
}

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

// Routing only; the service owns source validation and accepted source formats.
function isSourceQuery(input: string) {
  return /^https?:\/\//iu.test(input) || /^[\w.-]+\/\S+$/u.test(input);
}

/** Window-local state: writes continue when the library view closes. */
export function createSkillLibrary(api: SkillLibraryApi) {
  let state: SkillLibraryState = {
    tab: 'discover',
    query: '',
    results: null,
    pending: null,
    readError: '',
    retry: null,
    inventory: { skills: [], loaded: false, loading: false, error: '' },
    review: null,
    mutation: null,
    removing: null,
    error: '',
    notice: null,
    openingSource: false,
  };
  const listeners = new Set<() => void>();
  let readVersion = 0;
  let inventoryVersion = 0;
  let externalVersion = 0;
  let expiryTimer: ReturnType<typeof setTimeout> | undefined;
  let onChanged = () => {};

  function update(patch: Partial<SkillLibraryState>) {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  }

  function clearExpiry() {
    clearTimeout(expiryTimer);
    expiryTimer = undefined;
  }

  function watchExpiry() {
    clearExpiry();
    const review = state.review;
    if (!review || review.expired) return;
    const expire = () => {
      if (state.review?.source.sourceId === review.source.sourceId)
        update({ review: { ...state.review, expired: true } });
    };
    const remaining = review.source.expiresAt - Date.now();
    if (remaining <= 0) expire();
    else expiryTimer = setTimeout(expire, remaining);
  }

  function abandonReads() {
    readVersion++;
    externalVersion++;
    update({ pending: null, openingSource: false, readError: '', retry: null });
  }

  async function reloadInstalled() {
    if (state.mutation) return;
    const version = ++inventoryVersion;
    update({ inventory: { ...state.inventory, loading: true, error: '' } });
    try {
      const result = await api.list();
      if (version === inventoryVersion)
        update({ inventory: { skills: result.skills, loaded: true, loading: false, error: '' } });
    } catch (error) {
      if (version === inventoryVersion)
        update({ inventory: { ...state.inventory, loading: false, error: message(error) } });
    }
  }

  async function read(request: PendingRead) {
    if (state.mutation) return;
    const version = ++readVersion;
    clearExpiry();
    update({
      pending: request,
      readError: '',
      retry: null,
      error: '',
      notice: null,
      removing: null,
      review: request.selection ? state.review : null,
    });
    try {
      if (request.kind === 'search') {
        const results = await api.search(request.input);
        if (version === readVersion) update({ results });
      } else {
        const source = await api.resolve(request.input);
        if (version !== readVersion) return;
        const wanted = request.selection ?? (request.name ? [request.name] : []);
        const selected = source.skills
          .filter((skill) => wanted.includes(skill.name) && !skill.conflict)
          .map((skill) => skill.name);
        update({
          review: {
            source,
            selected,
            reading:
              source.skills.find((skill) => skill.name === request.name)?.name ??
              source.skills[0]?.name ??
              '',
            expired: source.expiresAt <= Date.now(),
            invalidated: false,
          },
        });
        watchExpiry();
      }
    } catch (error) {
      if (version === readVersion) update({ readError: message(error), retry: request });
    } finally {
      if (version === readVersion) update({ pending: null });
    }
  }

  function changeTab(tab: LibraryTab) {
    if (state.mutation) return;
    abandonReads();
    clearExpiry();
    update({ tab, review: null, removing: null, error: '', notice: null });
  }

  async function mutate(mutation: Mutation) {
    if (state.mutation) return;
    const review = state.review;
    const target = state.inventory.skills.find((skill) => skill.name === state.removing);
    if (mutation.kind === 'install') {
      if (!review) return;
      if (!review.selected.length || review.invalidated || state.pending) return;
      if (review.source.expiresAt <= Date.now()) {
        update({ review: { ...review, expired: true } });
        return;
      }
    } else if (
      !target ||
      target.name !== mutation.name ||
      !target.removable ||
      target.origin !== 'marketplace'
    )
      return;

    inventoryVersion++;
    abandonReads();
    update({
      mutation,
      error: '',
      notice: null,
      inventory: { ...state.inventory, loading: false },
    });
    try {
      if (mutation.kind === 'install' && review) {
        const result = await api.install(review.source.sourceId, review.selected);
        clearExpiry();
        update({
          inventory: { skills: result.skills, loaded: true, loading: false, error: '' },
          review: null,
          tab: 'installed',
          notice: { kind: 'installed', count: result.installed.length },
        });
      } else if (mutation.kind === 'remove') {
        const result = await api.remove(mutation.name);
        update({
          inventory: { skills: result.skills, loaded: true, loading: false, error: '' },
          removing: null,
          notice: { kind: 'removed', name: mutation.name },
        });
      }
    } catch (error) {
      update({
        error: message(error),
        ...(state.review ? { review: { ...state.review, invalidated: true } } : {}),
      });
      // A failed write may be partial. Reconcile actual inventory without claiming success.
      const version = ++inventoryVersion;
      try {
        const result = await api.list();
        if (version === inventoryVersion)
          update({
            inventory: { skills: result.skills, loaded: true, loading: false, error: '' },
            removing: result.skills.some((skill) => skill.name === state.removing)
              ? state.removing
              : null,
          });
      } catch (readError) {
        if (version === inventoryVersion)
          update({ inventory: { ...state.inventory, error: message(readError), loading: false } });
      }
    } finally {
      update({ mutation: null });
      onChanged();
    }
  }

  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    open(changed: () => void) {
      onChanged = changed;
      watchExpiry();
      void reloadInstalled();
    },
    close() {
      abandonReads();
      inventoryVersion++;
      clearExpiry();
      update({
        inventory: { ...state.inventory, loading: false },
        removing: state.mutation ? state.removing : null,
      });
    },
    setQuery(query: string) {
      update({ query });
    },
    changeTab,
    reloadInstalled,
    search(input = state.query) {
      const value = input.trim();
      if (value.length < 2) return;
      update({ query: input });
      return read({
        input: value,
        kind: isSourceQuery(value) ? 'resolve' : 'search',
        fromQuery: true,
      });
    },
    resolve(input: string, name?: string) {
      return read({ input, name, kind: 'resolve', fromQuery: false });
    },
    retryRead() {
      if (state.retry) return read(state.retry);
    },
    refreshSource() {
      if (!state.review) return;
      return read({
        input: state.review.source.source,
        name: state.review.reading,
        selection: state.review.selected,
        kind: 'resolve',
        fromQuery: false,
      });
    },
    back() {
      if (state.mutation) return;
      abandonReads();
      clearExpiry();
      update({ review: null, error: '', notice: null });
    },
    select(name: string, checked: boolean) {
      const review = state.review;
      if (!review || state.mutation || state.pending || review.expired || review.invalidated)
        return;
      if (!review.source.skills.some((skill) => skill.name === name && !skill.conflict)) return;
      update({
        review: {
          ...review,
          selected: checked
            ? [...new Set([...review.selected, name])]
            : review.selected.filter((item) => item !== name),
        },
      });
    },
    readSkill(name: string) {
      if (state.review?.source.skills.some((skill) => skill.name === name))
        update({ review: { ...state.review, reading: name } });
    },
    requestRemoval(name: string) {
      if (state.mutation) return;
      const skill = state.inventory.skills.find((item) => item.name === name);
      if (skill?.origin === 'marketplace' && skill.removable)
        update({ removing: name, error: '', notice: null });
    },
    cancelRemoval() {
      if (!state.mutation) update({ removing: null, error: '' });
    },
    install: () => mutate({ kind: 'install' }),
    remove: () => (state.removing ? mutate({ kind: 'remove', name: state.removing }) : undefined),
    async openSource() {
      const source = state.review?.source;
      if (!source?.url || state.openingSource) return;
      const version = ++externalVersion;
      update({ openingSource: true, error: '' });
      try {
        await api.openExternal(source.url);
      } catch (error) {
        if (version === externalVersion && state.review?.source.sourceId === source.sourceId)
          update({ error: message(error) });
      } finally {
        if (version === externalVersion) update({ openingSource: false });
      }
    },
  };
}
