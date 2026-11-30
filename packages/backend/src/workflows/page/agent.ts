import type {
	AgentRequest,
	AgentRuntime,
} from "../../core/agents/agent-runtime.ts";
import {
	type Answers,
	parseQuestionForm,
	QUESTION_GUIDANCE,
	type QuestionForm,
	renderAnswers,
} from "../../core/run/questions.ts";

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

/** Ask the person running the task; undefined means nobody is listening or they cancelled. */
export type Ask = (form: QuestionForm) => Promise<Answers | undefined>;

export interface AgentReply {
	readonly text: string;
	/** Rendered answers, when the expert asked something and got an answer. */
	readonly answers?: string;
}

/**
 * Run an expert, letting it ask instead of guessing: a `<question-form>` in the reply pauses the
 * run for one answer round. One round per stage; an unanswered form still leaves a usable reply.
 */
export async function consult(
	runtime: AgentRuntime,
	request: AgentRequest,
	emit: (event: {
		readonly type: "agent:delta";
		readonly text: string;
	}) => void,
	signal: AbortSignal | undefined,
	ask: Ask | undefined,
): Promise<AgentReply> {
	const clarifiedRequest = {
		...request,
		prompt: [request.prompt, QUESTION_GUIDANCE].join("\n\n---\n\n"),
	};
	const first = await consume(runtime, clarifiedRequest, emit, signal, {
		allowEmpty: true,
	});
	const form = ask === undefined ? undefined : parseQuestionForm(first);
	if (form === undefined || ask === undefined) return { text: first };

	const answers = await ask(form);
	if (answers === undefined) return { text: first };
	const rendered = renderAnswers(form, answers);
	const second = await consume(
		runtime,
		{
			...request,
			prompt: [
				clarifiedRequest.prompt,
				`# 本轮补充回答（与此前需求一并执行）\n\n${rendered}`,
			].join("\n\n---\n\n"),
		},
		emit,
		signal,
		{ allowEmpty: true },
	);
	return { text: second.trim().length > 0 ? second : first, answers: rendered };
}
