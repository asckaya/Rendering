import type {
  ActiveRun,
  ArtifactInfo,
  ExpertInfo,
  ArtifactManifest as Manifest,
  ProjectInfo,
  RenderingEvent,
  RunRecord,
  SkillInfo,
  TaskOptions,
  ThemeInfo,
  WorkflowSpec,
} from '@rendering/backend/contracts';

export type {
  ActiveRun,
  ExpertInfo,
  ProjectInfo,
  RenderingEvent,
  RunRecord,
  SkillInfo,
  TaskOptions,
  WorkflowSpec,
};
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
/** The four catalogs the header reads, merged into the shape the panels render. */
export interface Metadata {
  experts: ExpertInfo[];
  skills: SkillInfo[];
  workflows: WorkflowSpec[];
  themes: ThemeInfo[];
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
