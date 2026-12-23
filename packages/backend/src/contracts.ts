/** Browser-safe entry point: DTOs are erased, and only the task schema and knowledge kinds are runtime values. */

export type { ModelApi, ModelConfig } from "./core/agents/model-registry.ts";
export type { FileConfig } from "./core/config/config-schema.ts";
export type { ExpertConfig, ThinkLevel } from "./core/config/expert-config.ts";
export type { ResolvedRules, RuleLayer } from "./core/config/rule-resolver.ts";
export {
	type ElementFeedback,
	type TaskOptions,
	taskOptionsSchema,
} from "./core/config/task-options.ts";
export type {
	FontScale,
	ThemeDefinition,
	ThemeInfo,
} from "./core/design/design-tokens.ts";
export type {
	DesignProvider,
	UiKit,
} from "./core/design/integrations/index.ts";
export type { Target } from "./core/design/target.ts";
export {
	KNOWLEDGE_KINDS,
	type KnowledgeEntry,
	type KnowledgeKind,
	type KnowledgeSearchHit,
	type KnowledgeSearchRequest,
	type KnowledgeSearchResult,
	type KnowledgeSourceDetail,
	type KnowledgeSourceSummary,
	type KnowledgeVersionStatus,
	type KnowledgeVersionSummary,
} from "./core/knowledge/types.ts";
export type { Artifact, ArtifactKind, Delivery } from "./core/run/artifacts.ts";
export type { Capability, CapabilityStatus } from "./core/run/capabilities.ts";
export type { Check, Finding, Level } from "./core/run/checks.ts";
export type { RenderingEvent, StepEvent } from "./core/run/event-bus.ts";
export type { Answers, Question, QuestionForm } from "./core/run/questions.ts";
export type { Report, Summary } from "./core/run/report.ts";
export type {
	ArtifactRecord,
	RunRecord,
	RunStatus,
	RunSummary,
} from "./core/run/run-store.ts";
export type { ActiveRun, ProjectInfo } from "./core/run/run-views.ts";
export type { TraceEntry } from "./core/run/trace.ts";
export type {
	RunUsage,
	TokenCost,
	TokenUsage,
} from "./core/run/usage.ts";
export type { StepSpec, WorkflowSpec } from "./core/run/workflow-spec.ts";
export type {
	ContractAssessment,
	ContractRegistry,
} from "./core/skills/skill-contracts.ts";
export type { SkillMeta } from "./core/skills/skill-schema.ts";
export type { ExpertInfo, SkillInfo } from "./modes/http/catalog.ts";
export type {
	ArtifactInfo,
	ArtifactManifest,
	Snapshot,
} from "./services/artifact-service.ts";
export type {
	EditableSettings,
	SettingsSnapshot,
} from "./services/settings-types.ts";
export type {
	SkillAssistantResult,
	SkillAssistantService,
	SkillUpdateProposal,
} from "./services/skill-assistant-types.ts";
export type { ContractChangeReport } from "./services/skill-contract-types.ts";
export type { SkillEvolutionService } from "./services/skill-evolution-types.ts";
export type {
	LibraryInstalledSkill,
	LibraryInstallRequest,
	LibraryInstallResponse,
	LibraryListResponse,
	LibraryRemoveRequest,
	LibraryRemoveResponse,
	LibraryResolvedSource,
	LibrarySearchResponse,
	LibrarySearchSkill,
} from "./services/skill-library-types.ts";
export type { TaskAttachment } from "./services/task-attachments.ts";
