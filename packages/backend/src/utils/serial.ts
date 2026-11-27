/**
 * Keyed serial execution.
 *
 * Two calls with the same key never overlap; different keys never wait for each other. The entry
 * disappears the moment the last holder settles, so the queue never outlives the work it holds and
 * `busy` answers a real question instead of "this key was used at some point".
 */
export interface SerialQueue {
	run<T>(key: string, task: () => Promise<T>): Promise<T>;
	busy(key: string): boolean;
	/** Keys with running or queued work. */
	size(): number;
	/** Wait for the work queued right now to settle; submissions after this call are not covered. */
	drain(): Promise<void>;
}

export function createSerialQueue(): SerialQueue {
	const tails = new Map<string, Promise<unknown>>();

	return {
		run<T>(key: string, task: () => Promise<T>): Promise<T> {
			const previous = tails.get(key) ?? Promise.resolve();
			// A failed holder must not block the next one: the queue serialises order, not outcome.
			const current = previous.then(task, task);
			// Settles after `current` and releases the key before the caller's `await` resumes.
			const settled: Promise<void> = current.then(
				() => {
					if (tails.get(key) === settled) tails.delete(key);
				},
				() => {
					if (tails.get(key) === settled) tails.delete(key);
				},
			);
			tails.set(key, settled);
			return current;
		},
		busy(key) {
			return tails.has(key);
		},
		size() {
			return tails.size;
		},
		drain() {
			return Promise.allSettled([...tails.values()]).then(() => undefined);
		},
	};
}
