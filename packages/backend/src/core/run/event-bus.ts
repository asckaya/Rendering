import type { ElementFeedback } from "../config/task-options.ts";
import type { TokenUsage } from "./usage.ts";

export interface ModelRetry {
	readonly retry: number;
	readonly maxRetries: number;
	readonly delayMs: number;
}

export type ContextCompaction = {
	readonly reason: "threshold" | "overflow" | "manual";
} & (
	| { readonly phase: "started" | "cancelled" | "failed" }
	| {
			readonly phase: "completed";
			readonly tokensBefore: number;
			readonly estimatedTokensAfter?: number;
			readonly willRetry: boolean;
	  }
);

/**
 * Orchestration events: one flat stream consumed by the UI, the CLI and logs.
 * Mapping it straight to SSE is the orchestration panel in the interface.
 */
export type RenderingEvent =
	| ({ readonly type: "agent:retry"; readonly step: string } & ModelRetry)
	| ({
			readonly type: "agent:compaction";
			readonly step: string;
	  } & ContextCompaction)
	| {
			readonly type: "run:limits";
			readonly nodeLimitsDisabled: true;
			readonly runTimeoutDisabled?: true;
			readonly reason: string;
	  }
	| {
			readonly type: "run:memory";
			readonly parentRunId?: string;
			readonly task: import("../config/task-options.ts").TaskOptions;
			readonly turns: readonly {
				readonly id: string;
				readonly input: string;
				readonly answers: readonly string[];
			}[];
	  }
	| {
			readonly type: "run:rescheduled";
			readonly nodes: readonly string[];
			readonly reason: string;
	  }
	| {
			readonly type: "run:plan";
			readonly nodes: readonly {
				readonly id: string;
				readonly title: string;
				readonly dependsOn: readonly string[];
			}[];
			readonly concurrency: number;
	  }
	| { readonly type: "run:paused"; readonly reason: string }
	| { readonly type: "run:resumed" }
	| {
			readonly type: "step:retry";
			readonly step: string;
			readonly attempt: number;
			readonly reason: string;
	  }
	| {
			readonly type: "run:feedback";
			readonly feedback: readonly ElementFeedback[];
	  }
	| {
			readonly type: "run:start";
			readonly workflow: string;
			readonly input: string;
	  }
	/** The project already runs something: queued for the lock, position starting at 1. */
	| {
			readonly type: "run:queued";
			readonly position: number;
			readonly project: string;
	  }
	/** The run needs an answer: the form travels in the event and the host renders it. */
	| {
			readonly type: "question:asked";
			readonly formId: string;
			/** Canonical form id: lets a worker that did not ask the question rebuild it. */
			readonly form: string;
			readonly title: string;
			readonly questions: readonly {
				readonly id: string;
				readonly label: string;
				readonly type: "radio" | "text" | "multi";
				readonly options: readonly string[];
				readonly required: boolean;
				readonly placeholder?: string | undefined;
				readonly default?: string | undefined;
			}[];
	  }
	| {
			readonly type: "question:answered";
			readonly formId: string;
			readonly answers: Readonly<Record<string, string>>;
	  }
	/** A question was skipped (timeout or user gave up) and the run continues. */
	| {
			readonly type: "question:skipped";
			readonly formId: string;
			readonly reason: string;
	  }
	| {
			readonly type: "step:start";
			readonly step: string;
			readonly attempt?: number;
			readonly title: string;
	  }
	| {
			readonly type: "step:done";
			readonly step: string;
			readonly attempt?: number;
			readonly ms: number;
	  }
	| {
			readonly type: "step:fail";
			readonly step: string;
			readonly attempt?: number;
			readonly error: string;
	  }
	| {
			readonly type: "step:skip";
			readonly step: string;
			/** Present for a step skipped before it started, so the UI can name it. */
			readonly title?: string;
			readonly reason: string;
	  }
	| {
			readonly type: "agent:delta";
			readonly step: string;
			readonly attempt?: number;
			readonly text: string;
	  }
	/** Streaming reasoning delta; the final thinking text is persisted on `agent:turn`. */
	| {
			readonly type: "agent:thinking";
			readonly step: string;
			readonly attempt?: number;
			readonly text: string;
	  }
	| {
			readonly type: "agent:tool";
			readonly step: string;
			readonly attempt?: number;
			readonly name: string;
			readonly callId?: string;
			readonly phase?: "started" | "completed";
			readonly startedAt?: number;
			readonly durationMs?: number;
			/** Path or command the call touched; absent when the tool reports no target. */
			readonly target?: string;
			/** False when the tool call itself failed. */
			readonly ok?: boolean;
			readonly input?: string;
			readonly output?: string;
			readonly inputTruncated?: boolean;
			readonly outputTruncated?: boolean;
	  }
	/** One finished model call, with the provider's own stop reason, thinking and token usage. */
	| ({
			readonly type: "agent:turn";
			readonly step: string;
			readonly stopReason: string;
			readonly model?: string;
			readonly provider?: string;
			readonly thinking?: string;
			readonly text?: string;
	  } & TokenUsage)
	/** Prompt prefix fingerprint: a changed hash invalidates the cache and drift names the section. */
	| {
			readonly type: "prompt:cache";
			readonly step: string;
			readonly attempt?: number;
			readonly hash: string;
			readonly changed: readonly string[];
	  }
	| {
			readonly type: "run:done";
			readonly ms: number;
			readonly files: readonly string[];
			readonly usage?: import("./usage.ts").RunUsage;
	  }
	| { readonly type: "run:fail"; readonly error: string }
	| { readonly type: "run:cancelled"; readonly reason: string };

/** Step events: `step` is filled by the workflow, not by the caller. */
/** A live event with its database position, so an SSE frame can carry `id:` for resumption. */
export type StreamedEvent = RenderingEvent & { readonly seq?: number };

export type StepEvent =
	| ({ readonly type: "agent:retry" } & ModelRetry)
	| ({ readonly type: "agent:compaction" } & ContextCompaction)
	| {
			readonly type: "prompt:cache";
			readonly hash: string;
			readonly changed: readonly string[];
	  }
	| {
			readonly type: "agent:thinking";
			readonly attempt?: number;
			readonly text: string;
	  }
	| {
			readonly type: "agent:tool";
			readonly name: string;
			readonly callId?: string;
			readonly phase?: "started" | "completed";
			readonly startedAt?: number;
			readonly durationMs?: number;
			readonly target?: string;
			readonly ok?: boolean;
			readonly input?: string;
			readonly output?: string;
			readonly inputTruncated?: boolean;
			readonly outputTruncated?: boolean;
	  }
	| ({
			readonly type: "agent:turn";
			readonly stopReason: string;
			readonly model?: string;
			readonly provider?: string;
			readonly thinking?: string;
			readonly text?: string;
	  } & TokenUsage)
	| {
			readonly type: "question:asked";
			readonly formId: string;
			/** Canonical form id: lets a worker that did not ask the question rebuild it. */
			readonly form: string;
			readonly title: string;
			readonly questions: readonly {
				readonly id: string;
				readonly label: string;
				readonly type: "radio" | "text" | "multi";
				readonly options: readonly string[];
				readonly required: boolean;
				readonly placeholder?: string | undefined;
				readonly default?: string | undefined;
			}[];
	  }
	| {
			readonly type: "question:answered";
			readonly formId: string;
			readonly answers: Readonly<Record<string, string>>;
	  }
	| {
			readonly type: "question:skipped";
			readonly formId: string;
			readonly reason: string;
	  };

type RenderingListener = (event: RenderingEvent) => void;

export interface EventBus {
	emit(event: RenderingEvent): void;
	subscribe(listener: RenderingListener): () => void;
}

export function createEventBus(): EventBus {
	const listeners = new Set<RenderingListener>();
	return {
		emit(event) {
			for (const listener of listeners) listener(event);
		},
		subscribe(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
	};
}
