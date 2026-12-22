import type {
  KnowledgeKind,
  KnowledgeSearchResult,
  KnowledgeSourceDetail,
  KnowledgeSourceSummary,
} from '@rendering/backend/contracts';
import i18n from './i18n';
import { createSseDecoder, type SseDecoder } from './lib/sse';
import type {
  ActiveRun,
  ArtifactManifest,
  ArtifactScope,
  ExpertInfo,
  Metadata,
  ProjectInfo,
  RunRecord,
  RunView,
  SkillInfo,
  StreamEvent,
  TaskOptions,
  WorkflowSpec,
} from './types';

export class ApiError extends Error {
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
const TOKEN_KEY = 'rendering.v1.token';
/** A token an admin issued and the person entered once; local installs never store one. */
function storedToken(): string | undefined {
  try {
    const value = localStorage.getItem(TOKEN_KEY)?.trim();
    return value === undefined || value.length === 0 ? undefined : value;
  } catch {
    return undefined;
  }
}
export function setStoredToken(token: string): void {
  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch {
    // A browser that blocks storage still works for this page load.
  }
}
interface SessionInfo {
  token?: string;
  user?: unknown;
  admin?: boolean;
}
let session: Promise<SessionInfo> | undefined;
function sessionInfo(): Promise<SessionInfo> {
  if (session === undefined) {
    const stored = storedToken();
    session = fetch('/api/session', {
      ...(stored === undefined ? {} : { headers: { Authorization: `Bearer ${stored}` } }),
    })
      .then(async (response) => {
        if (!response.ok) return {};
        const body = (await response.json()) as unknown;
        return typeof body === 'object' && body !== null ? (body as SessionInfo) : {};
      })
      .catch(() => ({}));
  }
  return session;
}
function writeToken(): Promise<string | undefined> {
  const stored = storedToken();
  if (stored !== undefined) return Promise.resolve(stored);
  return sessionInfo().then((info) =>
    typeof info.token === 'string' && info.token.length > 0 ? info.token : undefined,
  );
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
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  signal?: AbortSignal,
): Promise<T> {
  const method_ = method ?? (body === undefined ? 'GET' : 'POST');
  // `/settings` requires the token even for reads, so every call carries it once it is known.
  const headers = await trustworthyHeaders(body !== undefined);
  const response = await fetch(`/api${path}`, {
    method: method_,
    headers,
    ...(path.startsWith('/attachments') ? { cache: 'no-store' as const } : {}),
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal:
      signal ??
      AbortSignal.timeout(
        path === '/health'
          ? 2500
          : path.startsWith('/library/') || path === '/knowledge/import'
            ? 120000
            : 10000,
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
async function attachmentRequest(
  path: string,
  body?: { name: string; content: string },
  signal?: AbortSignal,
) {
  const result = await request<import('@rendering/backend/contracts').TaskAttachment>(
    path,
    body,
    undefined,
    undefined,
    signal,
  );
  if (
    !result ||
    typeof result.id !== 'string' ||
    typeof result.name !== 'string' ||
    typeof result.characters !== 'number'
  )
    throw new Error(i18n.t('composer.attachmentInvalidResponse'));
  return result;
}
export const api = {
  session: () => sessionInfo(),
  knowledge: async () =>
    (await request<{ sources: KnowledgeSourceSummary[] }>('/knowledge')).sources,
  knowledgeSource: (id: string, versionId?: string) =>
    request<KnowledgeSourceDetail>(
      `/knowledge/sources/${encodeURIComponent(id)}${versionId === undefined ? '' : `?version=${encodeURIComponent(versionId)}`}`,
    ),
  knowledgeSearch: (input: {
    query: string;
    kind?: KnowledgeKind;
    limit?: number;
    project?: string;
  }) => {
    const params = new URLSearchParams({ q: input.query });
    if (input.kind !== undefined) params.set('kind', input.kind);
    if (input.limit !== undefined) params.set('limit', String(input.limit));
    if (input.project) params.set('project', input.project);
    return request<KnowledgeSearchResult>(`/knowledge/search?${params.toString()}`);
  },
  knowledgeImport: (input: {
    name: string;
    content: string;
    title?: string;
    note?: string;
    project?: string | null;
    sourceId?: string;
    publish?: boolean;
  }) => request<KnowledgeSourceDetail>('/knowledge/import', input),
  knowledgePublish: (versionId: string) =>
    request<KnowledgeSourceDetail>(
      `/knowledge/versions/${encodeURIComponent(versionId)}/publish`,
      {},
    ),
  attachment: (id: string) => attachmentRequest(`/attachments/${encodeURIComponent(id)}`),
  uploadAttachment: (name: string, content: string, signal?: AbortSignal) =>
    attachmentRequest('/attachments', { name, content }, signal),
  health: () => request<{ ok: boolean; skills: number }>('/health'),
  runs: async (limit = 100) => (await request<{ runs: RunRecord[] }>(`/runs?limit=${limit}`)).runs,
  active: async () => (await request<{ runs: ActiveRun[] }>('/runs/active')).runs,
  projects: async () => (await request<{ projects: ProjectInfo[] }>('/projects')).projects,
  createProject: (name: string) => request<ProjectInfo>('/projects', { name }),
  updateProject: (slug: string, patch: { name?: string; pinned?: boolean }) =>
    request<ProjectInfo>(`/projects/${encodeURIComponent(slug)}`, patch, undefined, 'PATCH'),
  deleteProject: (slug: string) =>
    request<{ runs: number }>(
      `/projects/${encodeURIComponent(slug)}`,
      undefined,
      undefined,
      'DELETE',
    ),
  updateThread: (id: string, patch: { title?: string | null; pinned?: boolean }) =>
    request<{ id: string; title: string | null; pinned: boolean }>(
      `/threads/${encodeURIComponent(id)}`,
      patch,
      undefined,
      'PATCH',
    ),
  deleteThread: (id: string) =>
    request<{ runs: number }>(`/threads/${encodeURIComponent(id)}`, undefined, undefined, 'DELETE'),
  resume: (id: string) => request<{ id: string }>(`/runs/${encodeURIComponent(id)}/resume`, {}),
  cancel: (id: string) => request(`/runs/${encodeURIComponent(id)}/cancel`, {}),
  run: (id: string, after?: number) =>
    request<RunView>(
      `/runs/${encodeURIComponent(id)}${after === undefined ? '' : `?after=${after}`}`,
    ),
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
    const [experts, skills, workflows] = await Promise.all([
      request<{ experts: ExpertInfo[] }>('/experts'),
      request<{ skills: SkillInfo[] }>('/skills'),
      request<{ workflows: WorkflowSpec[] }>('/workflows'),
    ]);
    return { ...experts, ...skills, ...workflows };
  },
};
/** A dropped live stream resumes from its cursor for this long before the 5 s poll takes over. */
const RECONNECT_BASE_MS = 500;
const RECONNECT_LIMIT_MS = 30_000;

export async function stream(
  input: string,
  project: string,
  signal: AbortSignal,
  onEvent: (event: StreamEvent) => void,
  options: TaskOptions = {},
) {
  const response = await fetch('/api/runs', {
    method: 'POST',
    headers: await trustworthyHeaders(true),
    body: JSON.stringify({ input, project, options }),
    signal,
  });
  if (!response.ok) throw await failure(response);
  if (!response.body) throw new Error(i18n.t('errors.noEventStream'));
  let runId: string | undefined;
  let delivered = false;
  const events = createSseDecoder<StreamEvent>((event) => {
    if (event.type === 'run:id') runId = event.id;
    if (event.type === 'result') delivered = true;
    onEvent(event);
  });
  try {
    await readEvents(response.body, events);
  } catch (error) {
    // A dropped connection is resumable once the service named the run; before that the error
    // is the real failure.
    if (signal.aborted || runId === undefined || delivered) throw error;
  }
  // The run delivered its result or the person stopped it: nothing is left to replay.
  if (signal.aborted || runId === undefined || delivered) return;
  // Without a cursor the replay would start at the first event and apply frames twice.
  if (events.lastEventId() === undefined) return;
  await replayEvents(runId, events, signal);
}

/** Reads one event body to its end, closing the last frame if the connection drops mid-frame. */
async function readEvents(body: ReadableStream<Uint8Array>, events: SseDecoder) {
  const reader = body.getReader();
  const text = new TextDecoder();
  try {
    while (true) {
      const { done, value } = await reader.read();
      events.push(text.decode(value, { stream: !done }), done);
      if (done) return;
    }
  } catch (error) {
    events.push('', true);
    throw error;
  } finally {
    reader.releaseLock();
  }
}

/**
 * Replays the persisted events of a run after its live stream dropped. The endpoint closes once the
 * run reaches a terminal state, and `api.run` in the caller settles the delivery afterwards, so a
 * replay that ended is never restarted. Lost connections retry with backoff until the run is over.
 */
async function replayEvents(runId: string, events: SseDecoder, signal: AbortSignal) {
  const startedAt = Date.now();
  let wait = RECONNECT_BASE_MS;
  while (!signal.aborted) {
    await pause(wait, signal);
    if (signal.aborted) return;
    const headers = await trustworthyHeaders(false);
    const lastEventId = events.lastEventId();
    if (lastEventId !== undefined) headers['Last-Event-ID'] = lastEventId;
    try {
      const response = await fetch(`/api/runs/${encodeURIComponent(runId)}/events`, {
        headers,
        signal,
      });
      if (response.ok) {
        if (!response.body) return;
        await readEvents(response.body, events);
        return;
      }
      // A run this session may not read will not become readable by retrying.
      if (response.status < 500) return;
    } catch {
      if (signal.aborted) return;
    }
    const elapsed = Date.now() - startedAt;
    if (elapsed >= RECONNECT_LIMIT_MS) return;
    wait = Math.min(wait * 2, RECONNECT_LIMIT_MS - elapsed);
  }
}

function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    let timer: ReturnType<typeof setTimeout>;
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    timer = setTimeout(finish, ms);
    signal.addEventListener('abort', finish, { once: true });
  });
}
