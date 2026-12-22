import { availableParallelism } from "node:os";

/** What this machine may do at once, derived once from its core count. */
export interface Capacity {
	readonly cores: number;
	/** Runs one worker may execute at once: a run mostly waits on the model. */
	readonly runs: number;
	/** Browsers one worker may keep: a check is memory-bound, not CPU-bound. */
	readonly browsers: number;
}

/** Reserve headroom for renderers and concurrent work even in single-process deployments. */
export function capacity(cores: number = availableParallelism()): Capacity {
	const divisor = Math.max(1, Math.min(4, Math.floor(cores / 2)));
	return {
		cores,
		runs: Math.max(2, Math.floor((cores * 2) / divisor)),
		browsers: Math.max(1, Math.min(4, Math.floor(cores / divisor))),
	};
}
