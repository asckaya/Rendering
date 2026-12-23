/**
 * Agent runtime port.
 *
 * Orchestration depends on this interface, not on a specific SDK:
 * swapping the harness today or tomorrow leaves orchestration untouched.
 */

import type { KnowledgeQuery } from "../knowledge/types.ts";
import type { Ask } from "../run/questions.ts";
import type { TokenUsage } from "../run/usage.ts";

/** A skill is indexed in the session. Its full body stays in the run's frozen SKILL.md. */
interface AgentSkill {
	readonly name: string;
	readonly description: string;
	readonly dir: string;
}

export interface AgentRequest {
	/** Role and stage contract, separate from user input and reference material. */
	readonly systemPrompt?: string;
	/** Role label, used for orchestration, logs and prompt assembly only — never for routing. */
	readonly role: string;
	/** No workspace writes, shell or external MCP servers. */
	readonly readOnly?: boolean;
	/** The host selects the only page that browser tools may open. */
	readonly preview?: "dist" | "vite";
	readonly prompt: string;
	/** PNG screenshots from the current browser verification. */
	readonly imagePaths?: readonly string[];
	/** Skills this call may load; an empty array means none. */
	readonly skills?: readonly AgentSkill[];
	/** Workspace for this call. */
	readonly cwd?: string;
	/** Reference directories outside the workspace that read-only tools may inspect. */
	readonly readRoots?: readonly string[];
	/** Workspace-relative outputs. A trailing slash grants a directory tree. */
	readonly writePaths?: readonly string[];
	/** Model alias or provider/modelId; empty means the runtime default. */
	readonly model?: string;
	/** MCP server names this call may use. */
	readonly mcp?: readonly string[];
	/** Local tool allowlist. An empty list disables local tools. */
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
	| { readonly type: "images"; readonly attached: boolean }
	| { readonly type: "delta"; readonly text: string }
	/** Streaming reasoning text, emitted while the model is still thinking. */
	| { readonly type: "thinking"; readonly text: string }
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
			/** Tool arguments as readable text, capped before leaving the runtime. */
			readonly input?: string;
			/** Tool result as readable text, capped before leaving the runtime. */
			readonly output?: string;
			readonly inputTruncated?: boolean;
			readonly outputTruncated?: boolean;
	  }
	/**
	 * One finished model call. `stopReason` is the provider's own verdict: `length` means the
	 * output budget ran out, which is how a turn ends without text or tool calls. Every
	 * common token counter from the provider is carried on the event itself.
	 */
	| ({
			readonly type: "turn";
			readonly stopReason: string;
			readonly model?: string;
			readonly provider?: string;
			readonly thinking?: string;
			readonly text?: string;
	  } & TokenUsage)
	| { readonly type: "end"; readonly text: string };

export interface AgentRuntime {
	readonly id: string;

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
