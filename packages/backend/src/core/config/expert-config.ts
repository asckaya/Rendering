/** Thinking level, matching pi's values. */
export type ThinkLevel = "off" | "minimal" | "low" | "medium" | "high";

/** Configurable description of one expert: skills, MCP, tools and thinking level are all separate. */
export interface ExpertConfig {
	/** Stable id, present in events, logs and artifacts; also the profile directory name. */
	readonly id: string;
	readonly title: string;
	/** One-line summary for lists and the ledger. The full role contract is `instructions`. */
	readonly brief: string;
	/** Role contract from `config/experts/<id>/AGENTS.md`; empty means the brief is all there is. */
	readonly instructions?: string | undefined;
	/** Allowed skill names (from the skills directory). */
	readonly skills: readonly string[];
	/** Allowed MCP server names (keys in `mcp.json`). */
	readonly mcp: readonly string[];
	/**
	 * Design-tool sources this expert may query (see core/tools/design-tools.ts).
	 * Distinct from the runtime tool whitelist: this says which design sources it may query.
	 */
	readonly designTools?: readonly string[] | undefined;
	/** Local tools, subject to the stage's permissions. An empty list grants none. */
	readonly tools?: readonly string[] | undefined;
	/** Model alias from the model registry; empty uses the default model. */
	readonly model?: string | undefined;
	readonly thinkingLevel?: ThinkLevel | undefined;
}
