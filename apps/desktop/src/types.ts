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
  conversation?: {
    parentRunId?: string;
    task?: TaskOptions;
    turns: readonly { id: string; input: string; answers: readonly string[] }[];
  };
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
  /** Role contract from config/experts/<id>/AGENTS.md; null when the expert has none. */
  instructions?: string | null;
  model: string | null;
  skills: string[];
  mcp: string[];
}

export interface SkillInfo {
  name: string;
  description: string;
}
export interface WorkflowInfo {
  id: string;
  title: string;
  description: string;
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
  interface Window {}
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
