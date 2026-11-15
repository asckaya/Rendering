import type { AgentRequest, AgentRuntime } from "../../core/agent-runtime.ts";

/** Tools that read, write and execute: experts inspect the ground truth instead of trusting prompt prose. */
export const WRITE_TOOLS = ["read", "write", "edit", "bash"] as const;

export interface ConsumeOptions {
	/** Empty replies are allowed: roles that write files often act without talking. */
	readonly allowEmpty?: boolean;
}

export async function consume(
	runtime: AgentRuntime,
	request: AgentRequest,
	emit: (event: {
		readonly type: "agent:delta";
		readonly text: string;
	}) => void,
	signal?: AbortSignal,
	options: ConsumeOptions = {},
): Promise<string> {
	// Cancellation and timeouts must interrupt a running model call rather than wait for it to finish.
	const guarded: AgentRequest =
		signal === undefined ? request : { ...request, signal };
	let text = "";
	for await (const event of runtime.run(guarded)) {
		if (event.type === "delta") {
			text += event.text;
			emit({ type: "agent:delta", text: event.text });
		}
	}
	const trimmed = text.trim();
	// Steps that need text (advisor notes, for example) must actually speak; silence means the gateway or model failed.
	if (trimmed.length === 0 && options.allowEmpty !== true) {
		throw new Error(
			`模型没有返回任何内容（角色 ${request.role}）；先确认模型网关可达、模型名有效`,
		);
	}

	return trimmed;
}
