import type { AgentRequest } from "../../core/agents/agent-runtime.ts";
import type { StepContext } from "../../core/run/workflow-step.ts";
import type { PageState } from "./state.ts";

interface ConsumeOptions {
	readonly quiet?: boolean;
	readonly onImages?: (attached: boolean) => void;
	/** Empty replies are allowed: roles that write files often act without talking. */
	readonly allowEmpty?: boolean;
}

export async function consume(
	ctx: StepContext<PageState>,
	request: Pick<
		AgentRequest,
		"role" | "prompt" | "writePaths" | "readOnly" | "imagePaths"
	>,
	options: ConsumeOptions = {},
): Promise<string> {
	let text = "";
	for await (const event of ctx.runtime.run({
		...request,
		cwd: ctx.workspace,
		signal: ctx.signal,
	})) {
		if (event.type === "images") options.onImages?.(event.attached);
		if (event.type === "delta") {
			text += event.text;
			if (!options.quiet) ctx.emit({ type: "agent:delta", text: event.text });
		}
		if (event.type === "end") text = event.text;
	}
	const trimmed = text.trim();
	if (trimmed.length === 0 && options.allowEmpty !== true) {
		throw new Error(`${request.role} 没有返回内容`);
	}

	return trimmed;
}
