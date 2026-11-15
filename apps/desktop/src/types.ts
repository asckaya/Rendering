import type {
  ActiveRun,
  ArtifactInfo,
  ArtifactManifest as Manifest,
  RenderingEvent,
  RunRecord,
  TaskOptions,
} from '@rendering/backend/contracts';

export type { ActiveRun, RenderingEvent, RunRecord, TaskOptions };
export type ComposerActivity = 'idle' | 'submitting' | 'running' | 'stopping' | 'demo';
export type StreamEvent =
  | RenderingEvent
  | { type: 'run:id'; id: string }
  | { type: 'result'; id: string; files: string[] };
export interface RunView {
  record: RunRecord;
  events: RenderingEvent[];
}
export type Artifact = ArtifactInfo;
export type ArtifactManifest = Manifest & { previewUrl?: string };
export interface ArtifactScope {
  type: 'runs' | 'projects';
  id: string;
}
export interface Expert {
  id: string;
  title: string;
  brief: string;
  model: string | null;
  skills: string[];
  mcp: string[];
}
interface Bridge {
  request(path: string, body?: unknown, format?: 'text' | 'bytes'): Promise<unknown>;
  stream(id: string, input: string, project: string, options: TaskOptions): Promise<void>;
  cancel(id: string): void;
  selectPath(kind: 'tokens-file' | 'skill-directory'): Promise<string | undefined>;
  openExternal(url: string): Promise<void>;
  onEvent(
    callback: (
      id: string,
      event: StreamEvent | { type: 'transport:error'; error: string } | { type: 'transport:end' },
    ) => void,
  ): () => void;
}

export interface SkillInfo {
  name: string;
  description: string;
}
export interface WorkflowInfo {
  id: string;
  title: string;
  description: string;
  target: string;
  theme: string;
  steps: {
    id: string;
    title: string;
    kind: string;
    enabled: boolean;
    role?: string;
    roles?: string[];
  }[];
}
export interface Metadata {
  experts: Expert[];
  skills: SkillInfo[];
  workflows: WorkflowInfo[];
  themes: { id: string; name: string }[];
}
declare global {
  interface Window {
    rendering?: Bridge;
  }
}

export const statusLabels = {
  queued: '排队中',
  running: '正在设计',
  done: '已完成',
  failed: '运行失败',
  cancelled: '已停止',
};
export function duration(ms: number | null) {
  if (ms === null) return '进行中';
  return ms < 60_000
    ? `${Math.max(1, Math.round(ms / 1000))} 秒`
    : `${Math.floor(ms / 60_000)} 分 ${Math.round((ms % 60_000) / 1000)} 秒`;
}

export function download(name: string, contents: string | Uint8Array, type = 'text/plain') {
  const data = typeof contents === 'string' ? contents : new Uint8Array(contents).buffer;
  const url = URL.createObjectURL(new Blob([data], { type }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
