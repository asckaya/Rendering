import type { ExpertConfig } from "../config/expert-config.ts";
import type { RenderingConfig } from "../config/spec.ts";
import type { DeviceProfile } from "../design/devices.ts";
import type { Artifact } from "./artifacts.ts";
import type { Answers, QuestionForm } from "./questions.ts";
import type { RunState } from "./run-state.ts";
import type { Workflow } from "./workflow.ts";
import type { WorkflowSpec } from "./workflow-spec.ts";

/** One block or element comment carried into a workflow. */
interface WorkflowFeedback {
	readonly file: string;
	readonly uiId?: string;
	readonly region?: string;
	readonly tag?: string;
	readonly path?: string;
	readonly text?: string;
	readonly comment: string;
}

/**
 * Inputs every registered workflow may use. Product-specific options stay in the plugin that
 * knows the workflow, not in the runner.
 */
export interface WorkflowBuildContext {
	readonly id: string;
	/** Current user instruction, excluding prior turns and quoted attachments. */
	readonly requestText?: string;
	/** Validated per-task options; optional for direct plugin callers and tests. */
	readonly task?: import("../config/task-options.ts").TaskOptions;
	readonly spec: WorkflowSpec | undefined;
	readonly config: RenderingConfig;
	readonly experts: readonly ExpertConfig[];
	readonly skills: readonly import("../skills/skill-registry.ts").Skill[];
	readonly contracts:
		| import("../skills/skill-contracts.ts").ContractRegistry
		| undefined;
	readonly devices: readonly DeviceProfile[];
	/** Repository assets for this run; a restored journal points at its frozen copy. */
	readonly resourceRoot: string;
	readonly workspace: string;
	readonly projectDir: string;
	readonly artifactsDir: string;
	readonly continuationSource: string | undefined;
	readonly feedback: readonly WorkflowFeedback[] | undefined;
	readonly answerer:
		| ((form: QuestionForm) => Promise<Answers | undefined>)
		| undefined;
	readonly revision:
		| { readonly parentRunId: string; readonly files: readonly Artifact[] }
		| undefined;
	readonly parentTokens: Uint8Array | undefined;
}

export interface WorkflowPlugin<S extends RunState> {
	readonly id: string;
	create(context: WorkflowBuildContext): Workflow<S>;
}

/**
 * A registry carries the state type once. The engine can run any workflow whose state satisfies
 * the delivery contract; the application chooses which plugins to register.
 */
export class WorkflowRegistry<S extends RunState> {
	readonly #plugins = new Map<string, WorkflowPlugin<S>>();

	register(plugin: WorkflowPlugin<S>): this {
		if (this.#plugins.has(plugin.id))
			throw new Error(`工作流插件重复注册：${plugin.id}`);
		this.#plugins.set(plugin.id, plugin);
		return this;
	}

	ids(): readonly string[] {
		return [...this.#plugins.keys()];
	}

	create(id: string, context: WorkflowBuildContext): Workflow<S> {
		const plugin = this.#plugins.get(id);
		if (!plugin) {
			throw new Error(
				`未注册的工作流：${id}。已注册：${this.ids().join("、") || "无"}`,
			);
		}
		return plugin.create(context);
	}
}

export function defineWorkflowPlugin<S extends RunState>(
	plugin: WorkflowPlugin<S>,
): WorkflowPlugin<S> {
	return plugin;
}
