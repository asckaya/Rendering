import { availableParallelism } from "node:os";

/** What this machine may do at once, derived once from its core count. */
export interface Capacity {
	readonly cores: number;
	/** Worker processes sharing the database. */
	readonly workers: number;
	/** Runs one worker may execute at once: a run mostly waits on the model. */
	readonly runs: number;
	/** Browsers one worker may keep: a check is memory-bound, not CPU-bound. */
	readonly browsers: number;
}

/**
 * Three limits from one number.
 *
 * A worker is a process that owns runs; a run spends most of its life waiting for a model turn;
 * a browser check holds a real renderer in memory. So runs can exceed cores, browsers cannot, and
 * workers sit in between: half the cores keeps the machine responsive while a check bursts.
 */
export function capacity(cores: number = availableParallelism()): Capacity {
	const workers = Math.max(1, Math.min(4, Math.floor(cores / 2)));
	return {
		cores,
		workers,
		runs: Math.max(2, Math.floor((cores * 2) / workers)),
		browsers: Math.max(1, Math.min(4, Math.floor(cores / workers))),
	};
}
