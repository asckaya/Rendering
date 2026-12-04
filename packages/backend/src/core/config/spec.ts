import type { AgentRuntime } from "../agents/agent-runtime.ts";
import type { ModelConfig } from "../agents/model-registry.ts";
import type { FontScale } from "../design/design-tokens.ts";
import type { ExpertConfig } from "./expert-config.ts";
import type { RuleLayer } from "./rule-resolver.ts";

/**
 * Resolved run configuration: absolute paths and live instances only.
 *
 * It is the single application-layer input; the CLI and the HTTP adapter
 * each resolve their own configuration into this shape.
 */
interface SkillPolicy {
	readonly namespace: string;
	readonly publisher: string;
	readonly ontologyFile: string;
}

export interface RenderingConfig {
	/** Runtime browser installation; discovered from the repository root, not task content. */
	readonly browserExecutable?: string;
	readonly thinkingLevel?: import("./expert-config.ts").ThinkLevel;
	readonly tools?: readonly string[];
	readonly skillRoots: readonly string[];
	readonly skillPolicy: SkillPolicy;
	readonly outDir: string;
	readonly databasePath: string;
	readonly agentDir: string;
	/** Repository root: design systems and templates resolve below it. */
	readonly rootDir: string;
	/** Clarification loop provided by the transport (readline for the CLI, pending requests over HTTP). */
	readonly answerer?: (
		form: import("../run/questions.ts").QuestionForm,
	) => Promise<import("../run/questions.ts").Answers | undefined>;
	readonly workspaceRoot: string;
	readonly keepWorkspace: boolean;
	readonly maxRepairRounds: number;
	/** Headless browsers this process may run at once. */
	readonly browserConcurrency: number;
	/** Runs that may execute at once; 0 disables the queue. */
	readonly maxConcurrentRuns: number;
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
	readonly models?: readonly ModelConfig[] | undefined;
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
