import type { AgentRuntime } from "../agents/agent-runtime";
import type { ModelConfig } from "../agents/model-registry";
import type { FontScale } from "../design/design-tokens";
import type { ExpertConfig } from "./expert-config";
import type { RuleLayer } from "./rule-resolver";

/**
 * Resolved run configuration: absolute paths and live instances only.
 *
 * It is the single application-layer input; the CLI, HTTP and the Electron main process
 * each resolve their own configuration into this shape.
 */
export interface RenderingConfig {
	/** Runtime browser installation; discovered from the repository root, not task content. */
	readonly browserExecutable?: string;
	readonly thinkingLevel?: import("./expert-config").ThinkLevel;
	readonly tools?: readonly string[];
	readonly skillRoots: readonly string[];
	readonly outDir: string;
	readonly databasePath: string;
	readonly agentDir: string;
	/** Repository root: design systems and templates resolve below it. */
	readonly rootDir: string;
	/** Clarification loop provided by the transport (readline for the CLI, pending requests over HTTP). */
	readonly answerer?: (
		form: import("../run/questions").QuestionForm,
	) => Promise<import("../run/questions").Answers | undefined>;
	readonly workspaceRoot: string;
	readonly keepWorkspace: boolean;
	readonly maxRepairRounds: number;
	/** Colour mode. */
	readonly themeMode: "light" | "dark" | "auto";
	/** Design-system package id. */
	readonly designSystem: string;
	/** Explicit template id; empty means automatic choice. */
	readonly template?: string | undefined;
	/** Orchestration directory. */
	readonly workflowDir: string;
	/** Default expert team id. */
	readonly workflow: string;
	readonly designProvider?:
		| {
				readonly id: string;
				readonly ref: string;
				readonly baseUrl?: string | undefined;
				readonly token?: string | undefined;
		  }
		| undefined;
	readonly uiKit?: string | undefined;
	readonly experts: readonly ExpertConfig[];
	readonly models: readonly ModelConfig[];
	readonly rules: readonly RuleLayer[];
	readonly runtime: AgentRuntime;
	/** 0 means no total execution deadline. */
	readonly timeoutMs: number;
	readonly target: string;
	readonly designSource?:
		| { readonly kind: "tokens-json"; readonly path: string }
		| undefined;
	readonly theme: string;
	readonly fontScale: FontScale;
}
