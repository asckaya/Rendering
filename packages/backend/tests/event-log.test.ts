import { afterEach, describe, expect, it } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEventLog, eventLogFromEnv } from "../src/utils/event-log.ts";

const dirs: string[] = [];
async function scratch() {
	const dir = await mkdtemp(join(tmpdir(), "rendering-event-log-"));
	dirs.push(dir);
	return dir;
}
afterEach(async () => {
	for (const dir of dirs.splice(0))
		await rm(dir, { recursive: true, force: true });
});

describe("event log", () => {
	it("appends every event of a run as one JSON line with a timestamp", async () => {
		const dir = await scratch();
		let clock = 1000;
		const log = createEventLog(dir, () => clock++);
		log.record("run-1", { type: "step:start", step: "design", title: "设计" });
		log.record("run-1", { type: "agent:delta", step: "design", text: "流式" });
		log.record("run-2", { type: "step:done", step: "design", ms: 42 });
		await log.close();
		const lines = (await readFile(join(dir, "run-1.ndjson"), "utf8"))
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line));
		expect(lines).toEqual([
			{
				at: 1000,
				event: { type: "step:start", step: "design", title: "设计" },
			},
			{
				at: 1001,
				event: { type: "agent:delta", step: "design", text: "流式" },
			},
		]);
		const other = (await readFile(join(dir, "run-2.ndjson"), "utf8")).trim();
		expect(JSON.parse(other)).toEqual({
			at: 1002,
			event: { type: "step:done", step: "design", ms: 42 },
		});
	});

	it("is opt-in: no directory means no record", () => {
		const saved = process.env.RENDERING_EVENT_LOG;
		delete process.env.RENDERING_EVENT_LOG;
		try {
			expect(eventLogFromEnv()).toBeUndefined();
		} finally {
			if (saved !== undefined) process.env.RENDERING_EVENT_LOG = saved;
		}
	});
});
