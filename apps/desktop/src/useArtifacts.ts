import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from './api';
import { demoHtml, demoReport, demoTokens } from './demo';
import i18n from './i18n';
import type { ArtifactManifest, ArtifactScope, RunView } from './types';

export const demoContents: Record<string, string> = {
  'page.html': demoHtml,
  'tokens.json': demoTokens,
  'report.md': demoReport,
};

function demoManifest(id: string): ArtifactManifest {
  return {
    available: true,
    previewEntry: id === 'demo-airline' ? 'page.html' : undefined,
    artifacts:
      id === 'demo-airline'
        ? Object.entries(demoContents).map(([name, value]) => ({
            name,
            kind: name.endsWith('.html') ? 'html' : name.endsWith('.json') ? 'json' : 'markdown',
            mime: name.endsWith('.html') ? 'text/html' : 'text/plain',
            bytes: new Blob([value]).size,
            mtime: 0,
            runId: id,
          }))
        : [],
  };
}

/** Files of the selected run, or of the project's latest delivery. */
export function useArtifacts(view: RunView | undefined, connected: boolean) {
  const [latestFor, setLatestFor] = useState('');
  const id = view?.record.id ?? '';
  const project = view?.record.project ?? '';
  const latest = latestFor === id && id !== '';
  const scope: ArtifactScope = latest ? { type: 'projects', id: project } : { type: 'runs', id };
  const status = view?.record.status;
  const query = useQuery({
    // A run rewrites its delivery when it finishes, so the status is part of the cache key.
    queryKey: ['artifacts', scope.type, scope.id, status],
    queryFn: async (): Promise<ArtifactManifest> => {
      if (id.startsWith('demo-')) return demoManifest(id);
      if (!connected) throw new Error(i18n.t('errors.artifactRead'));
      return api.artifacts(scope);
    },
    // The service only knows a run once it accepted the submission; asking earlier earns a 404
    // for the client-side id. Any accepted run has at least its start event persisted.
    enabled: id !== '' && (id.startsWith('demo-') || (view?.events.length ?? 0) > 0),
  });
  return {
    files: query.data?.artifacts ?? [],
    manifest: query.data,
    scope,
    latest,
    loading: query.isFetching,
    error: query.error instanceof Error ? query.error.message : '',
    showLatest: () => setLatestFor(id),
    showRun: () => setLatestFor(''),
    refresh: () => void query.refetch(),
  };
}
export type ArtifactsState = ReturnType<typeof useArtifacts>;
