/**
 * Agent runtime port.
 *
 * Orchestration depends on this interface, not on a specific SDK:
 * swapping the harness today or tomorrow leaves orchestration untouched.
 */

import type { Ask } from "../run/questions.ts";
import type { TokenUsage } from "../run/usage.ts";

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
	/** Reference directories outside the workspace that read-only tools may inspect. */
	readonly readRoots?: readonly string[];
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
	readonly signal?: AbortSignal;
	/** Overrides the thinking level for this call; generation tasks should use off so reasoning does not eat the output budget. */
	readonly thinkingLevel?: "off" | "minimal" | "low" | "medium" | "high";
}

export type AgentEvent =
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
