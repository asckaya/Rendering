import type {
  LibraryInstallResponse,
  LibraryListResponse,
  LibraryRemoveResponse,
  LibraryResolvedSource,
  LibrarySearchResponse,
} from '@rendering/backend/contracts';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { request } from './api';
import { createSkillLibrary } from './lib/skill-library';

const library = createSkillLibrary({
  list: () => request<LibraryListResponse>('/library/installed'),
  search: (query) =>
    request<LibrarySearchResponse>(`/library/search?q=${encodeURIComponent(query)}`),
  resolve: (source) => request<LibraryResolvedSource>('/library/sources', { source }),
  install: (sourceId, names) =>
    request<LibraryInstallResponse>('/library/install', { sourceId, names }),
  remove: (name) => request<LibraryRemoveResponse>('/library/remove', { name }),
  openExternal: async (url) => {
    // The source link belongs to the user's browser, not to this app.
    window.open(url, '_blank', 'noopener,noreferrer');
  },
});

export function useSkillLibrary(onChanged: () => void) {
  const changed = useRef(onChanged);
  changed.current = onChanged;
  useEffect(() => {
    library.open(() => changed.current());
    return library.close;
  }, []);
  const state = useSyncExternalStore(library.subscribe, library.getSnapshot);
  return { state, library };
}
