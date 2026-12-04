import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BaseCheckpointSaver } from "@langchain/langgraph";
import { redact } from "../../utils/redact.ts";
import type { AgentRuntime } from "../agents/agent-runtime.ts";
import {
	type ResolvedRules,
	type RuleLayer,
	resolveRules,
} from "../config/rule-resolver.ts";
import { isTimeout, RunCancelled, RunTimedOut } from "./errors.ts";
import {
	createEventBus,
	type EventBus,
	type RenderingEvent,
} from "./event-bus.ts";
import { runGraphWorkflow } from "./graph-workflow.ts";
import type { Answers, QuestionForm } from "./questions.ts";
import type { Step, StepContext } from "./workflow-step.ts";

export interface Workflow<S> {
	readonly id: string;
	readonly title: string;
	readonly engine?: "langgraph";
	readonly concurrency?: number;
	/** Immutable definition/configuration fingerprint used to reject stale checkpoints. */
	readonly revision?: string;
	preview?(state: S): {
		artifacts: readonly import("./artifacts.ts").Artifact[];
		directory?: string;
		/** Root document to open; absent when the workflow only produces a bundle. */
		entry?: string;
	};
	readonly approvals?: readonly NonNullable<Workflow<S>["approval"]>[];
	amend?(context: StepContext<S>, answers: Answers): Promise<void>;
	readonly approval?: {
		readonly before: string;
		form(state: S): QuestionForm | undefined;
		accept(context: StepContext<S>, answers: Answers): Promise<void>;
	};
	/** Rehydrate run-local resources without re-running completed expert steps. */
	restore?(state: S): Promise<void>;
	init(input: string): S;
	readonly steps: readonly Step<S>[];
}

export function defineWorkflow<S>(definition: Workflow<S>): Workflow<S> {
	return definition;
}

export interface RunOptions {
	readonly input: string;
	readonly answerer?: (form: QuestionForm) => Promise<Answers | undefined>;
	readonly graph?: {
		readonly threadId: string;
		readonly checkpointer: BaseCheckpointSaver;
		readonly resume?: boolean;
		/** Explicit per-run override; preserves the frozen graph and completed checkpoints. */
		readonly nodeLimitsDisabled?: boolean;
		readonly attempts?: Readonly<Record<string, number>>;
		readonly amendment?: {
			readonly id: string;
			readonly nodes: readonly string[];
			readonly answers: Answers;
		};
	};
	readonly runtime: AgentRuntime;
	readonly rules: readonly RuleLayer[];
	readonly bus?: EventBus;
	readonly signal?: AbortSignal;
	/** Time budget for this run, used only to word the timeout report. */
	readonly timeoutMs?: number;
	/** Working directory, defaulting to the current one. */
	readonly workspace?: string;
}

export interface TraceEntry {
	readonly step: string;
	readonly title: string;
	readonly ms: number;
	readonly status: "done" | "skipped";
	readonly attempt?: number;
}

export interface RunResult<S> {
	readonly state: S;
	readonly rules: ResolvedRules;
	readonly trace: readonly TraceEntry[];
	readonly ms: number;
}

export async function runWorkflow<S>(
	workflow: Workflow<S>,
	options: RunOptions,
): Promise<RunResult<S>> {
	if (workflow.engine === "langgraph")
		return runGraphWorkflow(workflow, options);
	const execution = createExecution(workflow, options);
	const state = workflow.init(options.input);
	const trace: TraceEntry[] = [];
	for (const current of workflow.steps)
		trace.push(await executeStep(current, state, execution));
	return {
		state,
		rules: execution.rules,
		trace,
		ms: Math.round(performance.now() - execution.startedAt),
	};
}

interface WorkflowExecution<S> {
	readonly workspace: string;
	readonly bus: EventBus;
	readonly signal: AbortSignal;
	readonly rules: ResolvedRules;
	readonly startedAt: number;
	readonly timeoutMs: number | undefined;
	context(current: Pick<Step<S>, "id">, state: S): StepContext<S>;
}

/** Both engines use the same cancellation, skip, event and error semantics. */
export function createExecution<S>(
	workflow: Workflow<S>,
	options: RunOptions,
): WorkflowExecution<S> {
	const bus = options.bus ?? createEventBus();
	const signal = options.signal ?? new AbortController().signal;
	const rules = resolveRules(options.rules);
	const startedAt = performance.now();
	const workspace =
		options.workspace ??
		(workflow.steps.length === 0
			? process.cwd()
			: mkdtempSync(join(tmpdir(), "rendering-run-")));
	bus.emit({ type: "run:start", workflow: workflow.id, input: options.input });
	const context = (current: Pick<Step<S>, "id">, state: S): StepContext<S> => ({
		input: options.input,
		state,
		rules,
		runtime: options.runtime,
		workspace,
		signal,
		emit: (event) =>
			bus.emit({ type: "agent:delta", step: current.id, text: event.text }),
		publish: (event) =>
			bus.emit({ ...event, step: current.id } as RenderingEvent),
	});
	return {
		workspace,
		bus,
		signal,
		rules,
		startedAt,
		context,
		timeoutMs: options.timeoutMs,
	};
}

export async function executeStep<S>(
	current: Step<S>,
	state: S,
	execution: ReturnType<typeof createExecution<S>>,
	attempt = 1,
): Promise<TraceEntry> {
	const { signal, bus } = execution;
	if (signal.aborted) {
		const reason: unknown = signal.reason;
		throw isTimeout(reason)
			? new RunTimedOut(current.id, execution.timeoutMs, { cause: reason })
			: new RunCancelled(current.id, { cause: reason });
	}
	const skipReason = current.skipReason ?? current.when?.(state);
	if (skipReason !== undefined) {
		bus.emit({
			type: "step:skip",
			step: current.id,
			title: current.title,
			reason: skipReason,
		});
		return { step: current.id, title: current.title, ms: 0, status: "skipped" };
	}
	const startedAt = performance.now();
	bus.emit({
		type: "step:start",
		step: current.id,
		attempt,
		title: current.title,
	});
	try {
		await current.run(execution.context(current, state));
		signal.throwIfAborted();
	} catch (error) {
		// Optional work must never swallow a stop request or a timeout.
		if (!current.optional || signal.aborted) {
			bus.emit({
				type: "step:fail",
				step: current.id,
				attempt,
				error: toMessage(error),
			});
			throw error;
		}
		bus.emit({
			type: "step:skip",
			step: current.id,
			title: current.title,
			reason: toMessage(error),
		});
		return {
			step: current.id,
			attempt,
			title: current.title,
			ms: Math.round(performance.now() - startedAt),
			status: "skipped",
		};
	}
	const ms = Math.round(performance.now() - startedAt);
	bus.emit({ type: "step:done", step: current.id, attempt, ms });
	return { step: current.id, title: current.title, ms, status: "done" };
}

function toMessage(error: unknown): string {
	return redact(error instanceof Error ? error.message : String(error));
}
