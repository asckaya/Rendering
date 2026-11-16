import { useEffect, useState } from 'react';
import { api } from './api';
import { demoHtml, demoReport, demoTokens } from './demo';
import i18n from './i18n';
import type { ArtifactManifest, ArtifactScope, RunView } from './types';

export const demoContents: Record<string, string> = {
  'page.html': demoHtml,
  'tokens.json': demoTokens,
  'report.md': demoReport,
};
export function useArtifacts(view: RunView | undefined, connected: boolean) {
  const [latestFor, setLatestFor] = useState('');
  const [snapshot, setSnapshot] = useState<{ key: string; manifest: ArtifactManifest }>();
  const [failure, setFailure] = useState({ key: '', message: '' });
  const [loading, setLoading] = useState(false);
  const [revision, setRevision] = useState(0);
  const id = view?.record.id ?? '';
  const project = view?.record.project ?? '';
  const latest = latestFor === id && !!id;
  const scope: ArtifactScope = latest ? { type: 'projects', id: project } : { type: 'runs', id };
  const key = `${id}:${latest}`;
  const status = view?.record.status;
  useEffect(() => {
    if (!id) return;
    let disposed = false;
    setLoading(true);
    setFailure({ key, message: '' });
    const result: Promise<ArtifactManifest> = id.startsWith('demo-')
      ? Promise.resolve({
          available: true,
          previewEntry: id === 'demo-airline' ? 'page.html' : undefined,
          artifacts:
            id === 'demo-airline'
              ? Object.entries(demoContents).map(([name, value]) => ({
                  name,
                  kind: name.endsWith('.html')
                    ? 'html'
                    : name.endsWith('.json')
                      ? 'json'
                      : 'markdown',
                  mime: name.endsWith('.html') ? 'text/html' : 'text/plain',
                  bytes: new Blob([value]).size,
                  mtime: 0,
                  runId: id,
                }))
              : [],
        })
      : connected
        ? api.artifacts(latest ? { type: 'projects', id: project } : { type: 'runs', id })
        : Promise.reject(new Error(i18n.t('errors.artifactRead')));
    void result
      .then((manifest) => {
        if (!disposed) setSnapshot({ key, manifest });
      })
      .catch((error) => {
        if (!disposed)
          setFailure({ key, message: error instanceof Error ? error.message : String(error) });
      })
      .finally(() => {
        if (!disposed) setLoading(false);
      });
    return () => {
      disposed = true;
    };
  }, [id, project, status, connected, latest, key, revision]);
  const manifest = snapshot?.key === key ? snapshot.manifest : undefined;
  return {
    files: manifest?.artifacts ?? [],
    manifest,
    scope,
    latest,
    loading,
    error: failure.key === key ? failure.message : '',
    showLatest: () => setLatestFor(id),
    showRun: () => setLatestFor(''),
    refresh: () => setRevision((value) => value + 1),
  };
}
export type ArtifactsState = ReturnType<typeof useArtifacts>;
