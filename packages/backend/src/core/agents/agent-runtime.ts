/**
 * Agent runtime port.
 *
 * Orchestration depends on this interface, not on a specific SDK:
 * swapping the harness today or tomorrow leaves orchestration untouched.
 */

import type { KnowledgeQuery } from "../knowledge/types.ts";
import type { Ask } from "../run/questions.ts";

/** Frozen knowledge versions captured when a run starts; resumed runs keep the same snapshot. */
export interface KnowledgeSnapshotRecord {
	readonly createdAt: number;
	readonly versionIds: readonly string[];
}

export interface AgentRequest {
	/** Role label, used for orchestration, logs and prompt assembly only — never for routing. */
	readonly role: string;
	/** Host-enforced analysis task: local read tools only, no MCP or design mutation tools. */
	readonly readOnly?: boolean;
	readonly prompt: string;
	/** PNG screenshots from the current browser verification. */
	readonly imagePaths?: readonly string[];
	/** Skills this call may load; an empty array means none. */
	readonly skills?: readonly string[];
	/** Working directory for this call; experts may write files and run commands there. */
	readonly cwd?: string;
	/** Model alias or provider/modelId; empty means the runtime default. */
	readonly model?: string;
	/** MCP server names this call may use. */
	readonly mcp?: readonly string[];
	/** Tool whitelist; empty follows the runtime default. */
	readonly tools?: readonly string[];
	/** Present when the caller can reach the person running the task; enables the ask tool. */
	readonly ask?: Ask;
	/** Design sources this expert may read; the runtime registers native function tools for them. */
	readonly designTools?: readonly string[];
	/** User-supplied design service URL, never a model-fillable tool argument. */
	readonly designToolBaseUrls?: Readonly<Record<string, string>>;
	/** Read-only design knowledge snapshot for this run; exposed to the model as `knowledge_search`. */
	readonly knowledge?: KnowledgeQuery;
	readonly signal?: AbortSignal;
	/** Overrides the thinking level for this call; generation tasks should use off so reasoning does not eat the output budget. */
	readonly thinkingLevel?: "off" | "minimal" | "low" | "medium" | "high";
}

export type AgentEvent =
	| { readonly type: "delta"; readonly text: string }
	| {
			readonly type: "tool";
			readonly name: string;
			readonly callId?: string;
			readonly phase?: "started" | "completed";
			readonly startedAt?: number;
			readonly durationMs?: number;
			/** What the call touched: a path, a command, a URL. Absent when the tool takes no target. */
			readonly target?: string;
			/** False when the tool itself failed; the agent usually reacts in its next message. */
			readonly ok?: boolean;
	  }
	/**
	 * One finished model call. `stopReason` is the provider's own verdict: `length` means the
	 * output budget ran out, which is how a turn ends without text or tool calls.
	 */
	| {
			readonly type: "turn";
			readonly stopReason: string;
			readonly input: number;
			readonly output: number;
			readonly cacheRead: number;
	  }
	| { readonly type: "end"; readonly text: string };

export interface AgentRuntime {
	readonly id: string;
	canReadImages?(model?: string): Promise<boolean>;
	run(request: AgentRequest): AsyncIterable<AgentEvent>;
}

/** Fold streaming events into one final text. */
export async function collect(
	stream: AsyncIterable<AgentEvent>,
): Promise<string> {
	let text = "";
	for await (const event of stream) {
		if (event.type === "delta") text += event.text;
		if (event.type === "end") text = event.text;
	}
	return text;
}
