import type { ExpertConfig } from "../../core/config/expert-config.ts";
import type { DesignSource } from "../../core/design/design-source.ts";
import type { FontScale } from "../../core/design/design-tokens.ts";
import type { DeviceProfile } from "../../core/design/devices.ts";
import type { WorkflowSpec } from "../../core/run/workflow-spec.ts";
import type { ContractRegistry } from "../../core/skills/skill-contracts.ts";
import type { Skill } from "../../core/skills/skill-registry.ts";

/** Workflow options: experts, theme, target and design source all come from configuration, not code. */
export interface PageWorkflowOptions {
	/** Employee request, separate from quoted documents and accumulated reference text. */
	readonly requestText?: string;
	readonly contracts?: ContractRegistry;
	readonly browserExecutable?: string;
	readonly experts: readonly ExpertConfig[];
	readonly skills: readonly Skill[];
	readonly theme?: string;
	readonly fontScale?: FontScale;
	readonly maxRepairRounds?: number;
	readonly target?: string;
	readonly continuationSource?: string;
	readonly continuationReference?: string;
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
	/** Design-system package id (config/design-systems/<id>). */
	readonly designSystem?: string;
	/** Template id; empty picks one from the request. */
	readonly template?: string;
	/** Roots for design systems and templates (defaults under the repository root). */
	readonly designSystemRoot?: string;
	readonly templateRoot?: string;
	/** Root holding `standards/<id>.json`; omitted means no IT standard is checked. */
	readonly standardsRoot?: string;
	/** Root holding `policies/demand-routing.yaml`; omitted means everything runs automatically. */
	readonly policiesRoot?: string;
	/** Device matrix; the built-in presets apply when absent. */
	readonly devices?: readonly DeviceProfile[];
	/** Skills the router selected for a stage; empty when routing picked none. */
	readonly matchedSkills?: (stepId: string) => readonly string[];
	/** Block or element comments from a delivered page: each one is reworked on its own, keeping the rest. */
	readonly feedback?: readonly {
		readonly file: string;
		readonly uiId?: string;
		readonly region?: string;
		readonly tag?: string;
		readonly path?: string;
		readonly text?: string;
		readonly comment: string;
	}[];
	/** Review panel configuration; defaults apply when absent. */
	readonly critique?: import("../../core/run/critique.ts").CritiqueConfig;
	/** Clarification loop: present forms and take answers; when absent, questions are skipped. */
	readonly answerer?: (
		form: import("../../core/run/questions.ts").QuestionForm,
	) => Promise<import("../../core/run/questions.ts").Answers | undefined>;
}
