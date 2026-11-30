import { createWriteStream, mkdirSync, type WriteStream } from "node:fs";
import { join } from "node:path";
import type { RenderingEvent } from "../core/run/event-bus.ts";

/**
 * Opt-in NDJSON record of everything a run emits, deltas included.
 *
 * The database keeps the replayable events and deliberately drops streaming deltas, so it cannot
 * answer "what did the interface receive, and when". With `RENDERING_EVENT_LOG=<dir>` every event
 * the run bus emits is appended to `<dir>/<runId>.ndjson` as `{ at, event }`, which is what makes
 * a screenshot timeline and the wire comparable after the fact.
 */
export interface EventLog {
	record(runId: string, event: RenderingEvent): void;
	/** Resolves once every record is on disk. */
	close(): Promise<void>;
}

export function createEventLog(
	dir: string,
	now: () => number = Date.now,
): EventLog {
	mkdirSync(dir, { recursive: true });
	const streams = new Map<string, WriteStream>();
	return {
		record(runId, event) {
			let stream = streams.get(runId);
			if (!stream) {
				// Run ids are UUIDs, so the id is a safe file name.
				stream = createWriteStream(join(dir, `${runId}.ndjson`), {
					flags: "a",
				});
				streams.set(runId, stream);
			}
			stream.write(`${JSON.stringify({ at: now(), event })}\n`);
		},
		async close() {
			const open = [...streams.values()];
			streams.clear();
			await Promise.all(
				open.map((stream) => new Promise((done) => stream.end(done))),
			);
		},
	};
}

/** `RENDERING_EVENT_LOG=<dir>` turns the record on; without it a run emits nothing extra. */
export function eventLogFromEnv(): EventLog | undefined {
	const dir = process.env.RENDERING_EVENT_LOG;
	return dir ? createEventLog(dir) : undefined;
}
