import i18n from './i18n';
import { createSseDecoder } from './lib/sse.mjs';
import type {
  ActiveRun,
  ArtifactManifest,
  ArtifactScope,
  Expert,
  Metadata,
  RunRecord,
  RunView,
  SkillInfo,
  StreamEvent,
  TaskOptions,
  WorkflowInfo,
} from './types';

class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}
async function failure(response: Response) {
  const body = (await response.json().catch(() => ({}))) as {
    detail?: string;
    error?: string;
    title?: string;
  };
  return new ApiError(
    body.detail || body.error || body.title || i18n.t('errors.http', { status: response.status }),
    response.status,
  );
}
export async function request<T>(
  path: string,
  body?: unknown,
  format?: 'text' | 'bytes',
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE',
): Promise<T> {
  if (window.rendering) return window.rendering.request(path, body, format) as Promise<T>;
  const response = await fetch(`/api${path}`, {
    method: method ?? (body === undefined ? 'GET' : 'POST'),
    ...(body === undefined
      ? {}
      : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(
      path === '/health' ? 2500 : path.startsWith('/library/') ? 120000 : 10000,
    ),
  });
  if (!response.ok) throw await failure(response);
  if (response.status === 204) return undefined as T;
  if (format === 'bytes') return new Uint8Array(await response.arrayBuffer()) as T;
  return (
    format !== 'text' && response.headers.get('content-type')?.includes('json')
      ? response.json()
      : response.text()
  ) as Promise<T>;
}
export const api = {
  health: () => request<{ ok: boolean; skills: number }>('/health'),
  runs: async (limit = 100) => (await request<{ runs: RunRecord[] }>(`/runs?limit=${limit}`)).runs,
  active: async () => (await request<{ runs: ActiveRun[] }>('/runs/active')).runs,
  cancel: (id: string) => request(`/runs/${encodeURIComponent(id)}/cancel`, {}),
  run: (id: string) => request<RunView>(`/runs/${encodeURIComponent(id)}`),
  artifacts: (scope: ArtifactScope) =>
    request<ArtifactManifest>(`/${scope.type}/${encodeURIComponent(scope.id)}/artifacts`),
  artifact: (scope: ArtifactScope, name: string) =>
    request<string>(
      `/${scope.type}/${encodeURIComponent(scope.id)}/artifacts/${encodeURIComponent(name)}`,
      undefined,
      'text',
    ),
  artifactBytes: (scope: ArtifactScope, name: string) =>
    request<Uint8Array>(
      `/${scope.type}/${encodeURIComponent(scope.id)}/artifacts/${encodeURIComponent(name)}`,
      undefined,
      'bytes',
    ),
  answer: (id: string, answers: Record<string, string>) =>
    request(`/runs/${encodeURIComponent(id)}/answers`, { answers }),
  expertInstructions: (id: string) =>
    request<{ id: string; text: string }>(`/experts/${encodeURIComponent(id)}/instructions`),
  saveExpertInstructions: (id: string, text: string) =>
    request<{ id: string; text: string }>(
      `/experts/${encodeURIComponent(id)}/instructions`,
      { text },
      undefined,
      'PUT',
    ),
  clearExpertInstructions: (id: string) =>
    request<{ id: string; removed: boolean }>(
      `/experts/${encodeURIComponent(id)}/instructions`,
      undefined,
      undefined,
      'DELETE',
    ),
  async metadata(): Promise<Metadata> {
    const [experts, skills, workflows, themes] = await Promise.all([
      request<{ experts: Expert[] }>('/experts'),
      request<{ skills: SkillInfo[] }>('/skills'),
      request<{ workflows: WorkflowInfo[] }>('/workflows'),
      request<{ themes: Metadata['themes'] }>('/themes'),
    ]);
    return { ...experts, ...skills, ...workflows, ...themes };
  },
};
export async function stream(
  input: string,
  project: string,
  signal: AbortSignal,
  onEvent: (event: StreamEvent) => void,
  options: TaskOptions = {},
) {
  if (window.rendering) {
    const bridge = window.rendering;
    const id = crypto.randomUUID();
    await new Promise<void>((resolve, reject) => {
      let off = () => {};
      const finish = (error?: Error) => {
        off();
        signal.removeEventListener('abort', abort);
        error ? reject(error) : resolve();
      };
      const abort = () => {
        finish(new DOMException('Cancelled', 'AbortError'));
      };
      off = bridge.onEvent((key, event) => {
        if (key !== id) return;
        if (event.type === 'transport:end') finish();
        else if (event.type === 'transport:error') finish(new Error(event.error));
        else onEvent(event);
      });
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) {
        abort();
        return;
      }
      void bridge.stream(id, input, project, options).catch((error: Error) => finish(error));
    });
    return;
  }
  const response = await fetch('/api/runs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ input, project, options }),
    signal,
  });
  if (!response.ok) throw await failure(response);
  if (!response.body) throw new Error(i18n.t('errors.noEventStream'));
  const reader = response.body.getReader();
  const text = new TextDecoder();
  const events = createSseDecoder<StreamEvent>(onEvent);
  try {
    while (true) {
      const { done, value } = await reader.read();
      events.push(text.decode(value, { stream: !done }), done);
      if (done) break;
    }
  } finally {
    reader.releaseLock();
  }
}
