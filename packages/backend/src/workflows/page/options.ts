import type { DesignSource } from "../../core/design-source.ts";
import type { FontScale } from "../../core/design-tokens.ts";
import type { ExpertConfig } from "../../core/expert-config.ts";
import type { Skill } from "../../core/skill-registry.ts";
import type { WorkflowSpec } from "../../core/workflow-spec.ts";

/** Workflow options: experts, theme, target and design source all come from configuration, not code. */
export interface PageWorkflowOptions {
	readonly experts: readonly ExpertConfig[];
	readonly skills: readonly Skill[];
	readonly theme?: string;
	readonly fontScale?: FontScale;
	readonly maxRepairRounds?: number;
	readonly target?: string;
	readonly outputDir?: string;
	/** Orchestration spec: which steps are enabled, their order and model overrides. */
	readonly spec?: WorkflowSpec;
	/** Design source: the client's export overriding built-in tokens. */
	readonly designSource?: DesignSource;
	readonly designProvider?:
		| {
				readonly id: string;
				readonly ref: string;
				readonly baseUrl?: string | undefined;
				readonly token?: string | undefined;
		  }
		| undefined;
	readonly uiKit?: string;
	/** Colour mode; auto follows the system (pages fall back to prefers-color-scheme). */
	readonly themeMode?: "light" | "dark" | "auto";
	/** Design-system package id (design-systems/<id>). */
	readonly designSystem?: string;
	/** Template id; empty picks one from the request. */
	readonly template?: string;
	/** Roots for design systems and templates (defaults under the repository root). */
	readonly designSystemRoot?: string;
	readonly templateRoot?: string;
	readonly orchestrator?: string;
	/** Review panel configuration; defaults apply when absent. */
	readonly critique?: import("../../core/critique.ts").CritiqueConfig;
	/** Clarification loop: present forms and take answers; when absent, questions are skipped. */
	readonly answerer?: (
		form: import("../../core/questions.ts").QuestionForm,
	) => Promise<import("../../core/questions.ts").Answers | undefined>;
}
