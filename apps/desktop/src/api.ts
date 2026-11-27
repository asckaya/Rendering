import i18n from './i18n';
import { createSseDecoder } from './lib/sse';
import type {
  ActiveRun,
  ArtifactManifest,
  ArtifactScope,
  ExpertInfo,
  Metadata,
  RunRecord,
  RunView,
  SkillInfo,
  StreamEvent,
  TaskOptions,
  WorkflowSpec,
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
/**
 * Writes need the token the server issued at startup. The page fetches it once and keeps it in
 * memory: it never goes into a URL, a cookie or storage that survives a reload.
 */
let session: Promise<string | undefined> | undefined;
function writeToken(): Promise<string | undefined> {
  session ??= fetch('/api/session')
    .then((response) => (response.ok ? (response.json() as Promise<{ token: string }>) : undefined))
    .then((body) => body?.token)
    .catch(() => undefined);
  return session;
}

/**
 * Headers for a call the server must trust. Every write needs them, including the event stream,
 * which cannot go through `request` because it stays open while the run progresses.
 */
async function trustworthyHeaders(json: boolean): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  if (json) headers['Content-Type'] = 'application/json';
  const token = await writeToken();
  if (token !== undefined) headers.Authorization = `Bearer ${token}`;
  return headers;
}

export async function request<T>(
  path: string,
  body?: unknown,
  format?: 'text' | 'bytes',
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE',
  signal?: AbortSignal,
): Promise<T> {
  const method_ = method ?? (body === undefined ? 'GET' : 'POST');
  // `/settings` requires the token even for reads, so every call carries it once it is known.
  const headers = await trustworthyHeaders(body !== undefined);
  const response = await fetch(`/api${path}`, {
    method: method_,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal:
      signal ??
      AbortSignal.timeout(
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
  resume: (id: string) => request<{ id: string }>(`/runs/${encodeURIComponent(id)}/resume`, {}),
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
  answer: (id: string, answers: Record<string, string>, formId?: string) =>
    request(`/runs/${encodeURIComponent(id)}/answers`, { answers, formId }),
  importTokens: (content: string) => request<{ path: string }>('/import/tokens', { content }),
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
      request<{ experts: ExpertInfo[] }>('/experts'),
      request<{ skills: SkillInfo[] }>('/skills'),
      request<{ workflows: WorkflowSpec[] }>('/workflows'),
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
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = await writeToken();
  if (token !== undefined) headers.Authorization = `Bearer ${token}`;
  const response = await fetch('/api/runs', {
    method: 'POST',
    headers: await trustworthyHeaders(true),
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
