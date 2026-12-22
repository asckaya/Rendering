import { afterEach, describe, expect, it } from "bun:test";
import { openDatabase } from "../src/core/run/database.ts";
import { SqliteRunStore } from "../src/core/run/sqlite-run-store.ts";
import { normalizeUsage } from "../src/core/run/usage.ts";

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(() => {
	for (const cleanup of cleanups.splice(0)) cleanup();
});

function store() {
	const db = openDatabase(":memory:");
	const runStore = new SqliteRunStore(db);
	cleanups.push(() => runStore.close());
	runStore.create({
		id: "run-1",
		project: "demo",
		workflow: "page",
		input: "设计页面",
		startedAt: 1000,
	});
	return { db, runStore };
}

describe("token usage accounting", () => {
	it("normalises provider usage and rejects unpriced zero cost", () => {
		expect(
			normalizeUsage({
				input: 10,
				output: 5,
				cacheRead: 20,
				cacheWrite: 0,
				totalTokens: 35,
				cost: {
					input: 0,
					output: 0,
					cacheRead: 0,
					cacheWrite: 0,
					total: 0,
				},
			}),
		).toEqual({
			input: 10,
			output: 5,
			cacheRead: 20,
			cacheWrite: 0,
			cacheWrite1h: 0,
			reasoning: 0,
			imageOutput: 0,
			totalTokens: 35,
		});
	});

	it("records every model call and rolls the run totals up", () => {
		const { db, runStore } = store();
		runStore.appendEvent("run-1", {
			type: "step:start",
			step: "implement",
			title: "实现",
		});
		runStore.appendEvent("run-1", {
			type: "agent:turn",
			step: "implement",
			stopReason: "toolUse",
			model: "luban/Qwen3.8-27B",
			provider: "llab",
			input: 100,
			output: 20,
			cacheRead: 300,
			cacheWrite: 40,
			cacheWrite1h: 0,
			reasoning: 8,
			imageOutput: 0,
			totalTokens: 460,
			cost: {
				input: 0.01,
				output: 0.02,
				cacheRead: 0.003,
				cacheWrite: 0.002,
				total: 0.035,
				providerReported: true,
			},
		});
		runStore.appendEvent("run-1", {
			type: "agent:turn",
			step: "implement",
			stopReason: "stop",
			input: 50,
			output: 10,
			cacheRead: 500,
			cacheWrite: 0,
			cacheWrite1h: 0,
			reasoning: 2,
			imageOutput: 0,
			totalTokens: 560,
		});

		const calls = db
			.prepare(
				"SELECT step, model, provider, stop_reason, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, reasoning_tokens, total_tokens, cost_total FROM model_calls WHERE run_id = ? ORDER BY seq",
			)
			.all("run-1") as Record<string, unknown>[];
		expect(calls).toEqual([
			{
				step: "implement",
				model: "luban/Qwen3.8-27B",
				provider: "llab",
				stop_reason: "toolUse",
				input_tokens: 100,
				output_tokens: 20,
				cache_read_tokens: 300,
				cache_write_tokens: 40,
				reasoning_tokens: 8,
				total_tokens: 460,
				cost_total: 0.035,
			},
			{
				step: "implement",
				model: null,
				provider: null,
				stop_reason: "stop",
				input_tokens: 50,
				output_tokens: 10,
				cache_read_tokens: 500,
				cache_write_tokens: 0,
				reasoning_tokens: 2,
				total_tokens: 560,
				cost_total: null,
			},
		]);
		expect(runStore.get("run-1")?.usage).toEqual({
			calls: 2,
			input: 150,
			output: 30,
			cacheRead: 800,
			cacheWrite: 40,
			cacheWrite1h: 0,
			reasoning: 10,
			imageOutput: 0,
			totalTokens: 1020,
		});
		expect(runStore.list(10)[0]?.usage).toEqual(runStore.get("run-1")?.usage);
	});

	it("removes per-call and roll-up records with the owning run", () => {
		const { db, runStore } = store();
		runStore.appendEvent("run-1", {
			type: "agent:turn",
			step: "implement",
			stopReason: "stop",
			input: 1,
			output: 2,
			cacheRead: 3,
			cacheWrite: 0,
			cacheWrite1h: 0,
			reasoning: 0,
			imageOutput: 0,
			totalTokens: 6,
		});
		expect(runStore.deleteRuns(["run-1"])).toBe(1);
		expect(
			(
				db.prepare("SELECT count(*) AS n FROM model_calls").get() as {
					n: number;
				}
			).n,
		).toBe(0);
		expect(
			(
				db.prepare("SELECT count(*) AS n FROM run_usage").get() as {
					n: number;
				}
			).n,
		).toBe(0);
	});
});
