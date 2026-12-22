import type {
  ActiveRun,
  ExpertInfo,
  ArtifactManifest as Manifest,
  ProjectInfo,
  RenderingEvent,
  RunRecord,
  RunUsage,
  SkillInfo,
  TaskOptions,
  TokenCost,
  TokenUsage,
  WorkflowSpec,
} from '@rendering/backend/contracts';

export type {
  ActiveRun,
  ExpertInfo,
  ProjectInfo,
  RenderingEvent,
  RunRecord,
  RunUsage,
  SkillInfo,
  TaskOptions,
  TokenCost,
  TokenUsage,
  WorkflowSpec,
};
export type ComposerActivity = 'idle' | 'submitting' | 'running' | 'stopping';
export type StreamEvent =
  | RenderingEvent
  | { type: 'run:id'; id: string }
  | { type: 'result'; id: string; files: string[] };
export interface RunView {
  record: RunRecord;
  events: RenderingEvent[];
  /** Store position of the last event in `events`; the next poll continues after it. */
  cursor: number;
  conversation?: {
    parentRunId?: string;
    task?: TaskOptions;
    turns: readonly { id: string; input: string; answers: readonly string[] }[];
  };
}
export type ArtifactManifest = Manifest & { previewUrl?: string };
export interface ArtifactScope {
  type: 'runs' | 'projects';
  id: string;
}
/** The catalogs the header reads, merged into the shape the panels render. */
export interface Metadata {
  experts: ExpertInfo[];
  skills: SkillInfo[];
  workflows: WorkflowSpec[];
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
