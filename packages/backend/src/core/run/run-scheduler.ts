import { availableParallelism } from "node:os";
import PQueue from "p-queue";
import { RunCancelled } from "./errors.ts";

interface ScheduledRun<T> {
	readonly id: string;
	readonly signal: AbortSignal;
	/** Called once when the run has to wait, with its 1-based position in the queue. */
	readonly onQueued?: (position: number) => void;
	readonly task: () => Promise<T>;
}

/**
 * Process-wide cap on runs that execute at the same time.
 *
 * The per-project lock already serialises one project's writer; this queue bounds everything else
 * (different projects, one user starting many tasks). Waiting runs stay addressable: they keep
 * their id, their event stream and their place, so a client that reconnects still sees them.
 *
 * A limit of 0 disables the queue: the caller's task starts immediately.
 */
export interface RunScheduler {
	readonly limit: number;
	readonly active: number;
	readonly waiting: number;
	schedule<T>(input: ScheduledRun<T>): Promise<T>;
}

export function defaultRunConcurrency(cores = availableParallelism()): number {
	return Math.max(2, cores * 2);
}

export function createRunScheduler(limit: number): RunScheduler {
	const queue = new PQueue({
		concurrency: limit > 0 ? limit : Number.POSITIVE_INFINITY,
	});

	return {
		limit,
		get active() {
			return queue.pending;
		},
		get waiting() {
			return queue.size;
		},
		schedule<T>({ signal, onQueued, task }: ScheduledRun<T>): Promise<T> {
			if (signal.aborted) return Promise.reject(new RunCancelled());
			// The position is read before adding: p-queue has no per-item hook, and `size + 1` is
			// exact because scheduling is synchronous on this single thread.
			if (queue.size > 0 || queue.pending >= queue.concurrency)
				onQueued?.(queue.size + 1);

			let started = false;
			return queue
				.add(
					async () => {
						started = true;
						return task();
					},
					{ signal },
				)
				.catch((error: unknown) => {
					// p-queue rejects a queued item with the signal's reason; the domain error is
					// what callers and the run record understand.
					if (!started && signal.aborted) throw new RunCancelled();
					throw error;
				});
		},
	};
}
