import type {
	AgentEvent,
	AgentRequest,
	AgentRuntime,
} from "../../src/core/agents/agent-runtime.ts";

/**
 * Test double: returns scripted output per role.
 *
 * It exists only in tests, never in src — the runtime is always the real harness.
 */
export function fakeRuntime(
	responses: Readonly<Record<string, string>>,
	hooks: {
		/** Runs first and may throw: the shape of a turn that fails after its tools already ran. */
		readonly before?: (request: AgentRequest) => Promise<void>;
	} = {},
): AgentRuntime {
	return {
		id: "fake",
		async *run(request: AgentRequest): AsyncIterable<AgentEvent> {
			await hooks.before?.(request);
			const text = responses[request.role] ?? "";

			for (let index = 0; index < text.length; index += 16) {
				yield { type: "delta", text: text.slice(index, index + 16) };
			}

			yield { type: "end", text };
		},
	};
}
