import { availableParallelism } from "node:os";
import pLimit from "p-limit";

/**
 * Headless Chrome is the scarce resource in this service: one check spawns a full browser process
 * and a throwaway profile. A pool keeps the number of live browsers bounded per process, so queued
 * checks wait instead of the machine swapping.
 */
export interface BrowserPool {
	readonly size: number;
	run<T>(task: () => Promise<T>): Promise<T>;
}

export function createBrowserPool(size: number): BrowserPool {
	const limit = pLimit(Math.max(1, Math.floor(size)));
	return {
		size: Math.max(1, Math.floor(size)),
		run: (task) => limit(task),
	};
}

/**
 * Half the cores, at most four.
 *
 * A check is short (a few seconds) and mostly waits on the page; four browsers cover a burst
 * without the ~250 MB per browser adding up to a gigabyte for nothing.
 */
export function defaultBrowserConcurrency(
	cores: number = availableParallelism(),
): number {
	return Math.max(1, Math.min(4, Math.floor(cores / 2)));
}
