import pLimit from "p-limit";
import type { AgentRuntime } from "../agents/agent-runtime.ts";
import type { ResolvedRules } from "../config/rule-resolver.ts";

/** Everything a step receives: input, mutable state, rules, runtime and event sink. */
export interface StepContext<S> {
	/** Exclude explicit human response time from this node's active execution budget. */
	readonly waitForHuman?: <T>(wait: () => Promise<T>) => Promise<T>;
	readonly input: string;
	readonly state: S;
	readonly rules: ResolvedRules;
	readonly runtime: AgentRuntime;
	/** Working directory for this run; experts may read, write and execute there. */
	readonly workspace: string;
	readonly signal: AbortSignal;
	/** Text deltas for rendering. */
	readonly emit: (event: {
		readonly type: "agent:delta";
		readonly text: string;
	}) => void;
	/** Arbitrary events, for steps that report structured information. */
	readonly publish: (event: import("./event-bus.ts").StepEvent) => void;
}

export interface Step<S> {
	readonly id: string;
	readonly title: string;
	/** Skip on failure instead of aborting the whole pipeline. */
	readonly optional: boolean;
	readonly dependsOn?: readonly string[];
	/** Exclusive write paths; unordered writers must be disjoint. */
	readonly resources?: readonly string[];
	readonly inputs?: readonly string[];
	readonly retrySafe?: boolean;
	readonly budget?: {
		readonly timeoutMs?: number | undefined;
		readonly maxTools?: number | undefined;
		readonly maxOutputChars?: number | undefined;
		readonly retries?: number | undefined;
	};
	/** A non-empty value means the step was skipped: the workflow emits step:skip and writes the trace. */
	readonly skipReason?: string;
	/** Dynamic skip: evaluated against the current state, so a later step can depend on an earlier decision. */
	readonly when?: (state: S) => string | undefined;
	run(context: StepContext<S>): Promise<void>;
}

export function step<S>(
	id: string,
	title: string,
	run: (context: StepContext<S>) => Promise<void>,
	options: {
		readonly optional?: boolean;
		/**
		 * Dynamic skip: a non-empty value leaves the step unrun and records why. Used instead of an
		 * `if (!needed) return;` inside the body, which reports a green check for work nobody did.
		 */
		readonly when?: (state: S) => string | undefined;
	} = {},
): Step<S> {
	const built: Step<S> = {
		id,
		title,
		run,
		optional: options.optional ?? false,
	};
	return options.when === undefined ? built : { ...built, when: options.when };
}

/**
 * Parallel steps share one state object and each writes only its own keys.
 * A deliberate trade-off: no immutable state machinery for the skeleton, with conflicts reduced to disjoint writes.
 */
export function parallel<S>(
	id: string,
	title: string,
	steps: readonly Step<S>[],
	options: { readonly concurrency?: number } = {},
): Step<S> {
	return {
		id,
		title,
		optional: false,
		async run(context) {
			const limit = pLimit(options.concurrency ?? 4);
			const results = await Promise.allSettled(
				steps.map((child) => limit(() => child.run(context))),
			);
			const failure = results.find((result) => result.status === "rejected");
			if (failure?.status === "rejected") throw failure.reason;
		},
	};
}
