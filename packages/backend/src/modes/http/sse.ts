/** Deltas may be dropped under backpressure; every persisted event still goes out. */
const SSE_BACKLOG_BYTES = 256 * 1024;

const encoder = new TextEncoder();

export interface SseStream {
	readonly aborted: boolean;
	onAbort(listener: () => void): void;
	writeEvent(value: unknown, id?: number): Promise<void>;
	writeComment(text: string): Promise<void>;
}

function formatEvent(value: unknown, id?: number): string {
	const data = JSON.stringify(value)
		.split(/\r\n|\r|\n/u)
		.map((line) => `data: ${line}`)
		.join("\n");
	return `${id === undefined ? "" : `id: ${id}\n`}${data}\n\n`;
}

function typeOf(value: unknown): string | undefined {
	if (typeof value !== "object" || value === null || !("type" in value))
		return undefined;
	const { type } = value;
	return typeof type === "string" ? type : undefined;
}

class SseChannel implements SseStream {
	readonly readable: ReadableStream<Uint8Array>;
	#controller: ReadableStreamDefaultController<Uint8Array> | undefined;
	#aborted = false;
	#closed = false;
	#listeners = new Set<() => void>();
	#drain: (() => void)[] = [];

	constructor() {
		this.readable = new ReadableStream<Uint8Array>(
			{
				start: (controller) => {
					this.#controller = controller;
				},
				pull: () => {
					this.#wake();
				},
				cancel: () => {
					this.#markAborted();
				},
			},
			new ByteLengthQueuingStrategy({ highWaterMark: SSE_BACKLOG_BYTES }),
		);
	}

	get aborted(): boolean {
		return this.#aborted;
	}

	onAbort(listener: () => void): void {
		if (this.#aborted) listener();
		else this.#listeners.add(listener);
	}

	abort(): void {
		this.#markAborted();
	}

	close(): void {
		if (this.#closed || this.#aborted) return;
		this.#closed = true;
		try {
			this.#controller?.close();
		} catch {}
	}

	async writeEvent(value: unknown, id?: number): Promise<void> {
		if (this.#aborted) return;
		const type = typeOf(value);
		if (
			(type === "agent:delta" || type === "agent:thinking") &&
			this.#backedUp()
		)
			return;
		await this.#write(formatEvent(value, id));
	}

	async writeComment(text: string): Promise<void> {
		if (this.#aborted || this.#backedUp()) return;
		await this.#write(`: ${text}\n\n`);
	}

	#backedUp(): boolean {
		const desired = this.#controller?.desiredSize;
		return desired !== null && desired !== undefined && desired <= 0;
	}

	async #write(text: string): Promise<void> {
		await this.#waitForCapacity();
		if (this.#aborted || this.#closed || this.#controller === undefined) return;
		try {
			this.#controller.enqueue(encoder.encode(text));
		} catch {
			this.#markAborted();
		}
	}

	async #waitForCapacity(): Promise<void> {
		while (!this.#aborted && this.#backedUp()) {
			await new Promise<void>((resolve) => {
				this.#drain.push(resolve);
			});
		}
	}

	#wake(): void {
		for (const resolve of this.#drain.splice(0)) resolve();
	}

	#markAborted(): void {
		if (this.#aborted) return;
		this.#aborted = true;
		for (const listener of this.#listeners) {
			try {
				listener();
			} catch {}
		}
		this.#listeners.clear();
		this.#wake();
	}
}

export function sseResponse(
	request: Request,
	produce: (stream: SseStream) => Promise<void>,
): Response {
	const stream = new SseChannel();
	const onRequestAbort = () => stream.abort();
	if (request.signal.aborted) stream.abort();
	else request.signal.addEventListener("abort", onRequestAbort, { once: true });
	void produce(stream)
		.catch((error: unknown) => {
			console.error(error);
		})
		.finally(() => {
			request.signal.removeEventListener("abort", onRequestAbort);
			stream.close();
		});
	return new Response(stream.readable, {
		status: 200,
		headers: {
			"content-type": "text/event-stream; charset=utf-8",
			"cache-control": "no-cache",
		},
	});
}
