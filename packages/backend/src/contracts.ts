/** Browser-safe entry point: DTOs are erased, and the only runtime export is the task schema. */

export type { ModelApi, ModelConfig } from "./core/agents/model-registry";
export type { FileConfig } from "./core/config/config-schema";
export type { ExpertConfig, ThinkLevel } from "./core/config/expert-config";
export type { ResolvedRules, RuleLayer } from "./core/config/rule-resolver";
export {
	type ElementFeedback,
	type TaskOptions,
	taskOptionsSchema,
} from "./core/config/task-options";
export type {
	FontScale,
	ThemeDefinition,
} from "./core/design/design-tokens";
export type {
	DesignProvider,
	UiKit,
} from "./core/design/integrations/index";
export type { Target } from "./core/design/target";
export type { Artifact, ArtifactKind, Delivery } from "./core/run/artifacts";
export type { Capability, CapabilityStatus } from "./core/run/capabilities";
export type { Check, Finding, Level } from "./core/run/checks";
export type { RenderingEvent, StepEvent } from "./core/run/event-bus";
export type { Answers, Question, QuestionForm } from "./core/run/questions";
export type { Report, Summary } from "./core/run/report";
export type {
	ArtifactRecord,
	RunRecord,
	RunStatus,
	RunSummary,
} from "./core/run/run-store";
export type { TraceEntry } from "./core/run/workflow";
export type { StepSpec, WorkflowSpec } from "./core/run/workflow-spec";
export type {
	ContractAssessment,
	ContractRegistry,
} from "./core/skills/skill-contracts";
export type { SkillMeta } from "./core/skills/skill-schema";
export type { ExpertInfo, SkillInfo, ThemeInfo } from "./modes/http/catalog";
export type {
	ArtifactInfo,
	ArtifactManifest,
	Snapshot,
} from "./services/artifact-service";
export type { ActiveRun } from "./services/rendering-service";
export type {
	EditableSettings,
	SettingsSnapshot,
} from "./services/settings-service";
export type {
	SkillAssistantResult,
	SkillAssistantService,
	SkillUpdateProposal,
} from "./services/skill-assistant-service";
export type { ContractChangeReport } from "./services/skill-contract-service";
export type { SkillEvolutionService } from "./services/skill-evolution-service";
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
} from "./services/skill-library-service";
