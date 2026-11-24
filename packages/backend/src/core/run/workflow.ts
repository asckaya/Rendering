import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentRuntime } from "../agents/agent-runtime";
import {
	type ResolvedRules,
	type RuleLayer,
	resolveRules,
} from "../config/rule-resolver";
import { isTimeout, RunCancelled, RunTimedOut } from "./errors";
import {
	createEventBus,
	type EventBus,
	type RenderingEvent,
} from "./event-bus";
import type { Step, StepContext } from "./workflow-step";

export interface Workflow<S> {
	readonly id: string;
	readonly title: string;
	init(input: string): S;
	readonly steps: readonly Step<S>[];
}

export function defineWorkflow<S>(definition: Workflow<S>): Workflow<S> {
	return definition;
}

export interface RunOptions {
	readonly input: string;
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
	const bus = options.bus ?? createEventBus();
	const signal = options.signal ?? new AbortController().signal;
	const rules = resolveRules(options.rules);
	const state = workflow.init(options.input);
	const trace: TraceEntry[] = [];
	const startedAt = performance.now();

	bus.emit({ type: "run:start", workflow: workflow.id, input: options.input });

	// Create the working directory once per run; per-step creation splits ledger and artifacts across locations.
	const workspace =
		options.workspace ??
		(workflow.steps.length === 0
			? process.cwd()
			: mkdtempSync(join(tmpdir(), "rendering-run-")));

	for (const current of workflow.steps) {
		if (signal.aborted) {
			const reason = signal.reason as unknown;
			// A timeout must salvage artifacts and a cancellation must not; the two cannot be conflated.
			throw isTimeout(reason)
				? new RunTimedOut(current.id, options.timeoutMs, { cause: reason })
				: new RunCancelled(current.id, { cause: reason });
		}

		// Steps disabled by orchestration or by an earlier decision are still recorded, so the UI
		// can show "skipped · reason" instead of a green check for work that never ran.
		const skipReason = current.skipReason ?? current.when?.(state);
		if (skipReason !== undefined) {
			bus.emit({
				type: "step:skip",
				step: current.id,
				title: current.title,
				reason: skipReason,
			});
			trace.push({
				step: current.id,
				title: current.title,
				ms: 0,
				status: "skipped",
			});
			continue;
		}

		const stepStartedAt = performance.now();
		bus.emit({ type: "step:start", step: current.id, title: current.title });

		const context: StepContext<S> = {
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
		};

		try {
			await current.run(context);
		} catch (error) {
			if (!current.optional) {
				bus.emit({
					type: "step:fail",
					step: current.id,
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
			trace.push({
				step: current.id,
				title: current.title,
				ms: Math.round(performance.now() - stepStartedAt),
				status: "skipped",
			});
			continue;
		}

		const ms = Math.round(performance.now() - stepStartedAt);
		bus.emit({ type: "step:done", step: current.id, ms });
		trace.push({ step: current.id, title: current.title, ms, status: "done" });
	}

	const ms = Math.round(performance.now() - startedAt);
	// The application service owns run completion, after delivery is persisted.
	return { state, rules, trace, ms };
}

function toMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
