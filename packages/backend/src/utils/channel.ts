/**
 * Small helper that bridges callback APIs into an async iterable.
 * Every adapter (pi / codex) uses it to turn an event stream into an AsyncIterable.
 */
export interface Channel<T> extends AsyncIterable<T> {
	push(value: T): void;
	close(): void;
	fail(error: unknown): void;
}

export function channel<T>(): Channel<T> {
	const buffer: T[] = [];
	let done = false;
	let failure: { error: unknown } | undefined;
	let wake: (() => void) | undefined;

	const notify = (): void => {
		const resume = wake;
		wake = undefined;
		resume?.();
	};

	return {
		push(value) {
			if (done) return;
			buffer.push(value);
			notify();
		},
		close() {
			done = true;
			notify();
		},
		fail(error) {
			failure = { error };
			done = true;
			notify();
		},
		async *[Symbol.asyncIterator]() {
			for (;;) {
				const next = buffer.shift();
				if (next !== undefined) {
					yield next;
					continue;
				}
				if (failure) throw failure.error;
				if (done) return;
				await new Promise<void>((resolve) => {
					wake = resolve;
				});
			}
		},
	};
}
