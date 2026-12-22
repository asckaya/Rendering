import { describe, expect, it } from "bun:test";
import { RunCancelled } from "../src/core/run/errors.ts";
import { createRunScheduler } from "../src/core/run/run-scheduler.ts";

const tick = (ms = 5) =>
	new Promise<void>((resolve) => setTimeout(resolve, ms));

describe("run scheduler", () => {
	it("bounds concurrent runs, keeps order and reports queue positions", async () => {
		const scheduler = createRunScheduler(2);
		const started: string[] = [];
		const positions: number[] = [];
		let active = 0;
		let peak = 0;

		await Promise.all(
			["a", "b", "c", "d"].map((id) =>
				scheduler.schedule({
					id,
					signal: new AbortController().signal,
					onQueued: (position) => positions.push(position),
					task: async () => {
						active += 1;
						peak = Math.max(peak, active);
						started.push(id);
						await tick();
						active -= 1;
					},
				}),
			),
		);

		expect(peak).toBe(2);
		expect(started).toEqual(["a", "b", "c", "d"]);
		expect(positions).toEqual([1, 2]);
		expect(scheduler.active).toBe(0);
		expect(scheduler.waiting).toBe(0);
	});

	it("rejects a waiting run when it is cancelled", async () => {
		const scheduler = createRunScheduler(1);
		const first = scheduler.schedule({
			id: "first",
			signal: new AbortController().signal,
			task: () => tick(10),
		});
		const controller = new AbortController();
		const second = scheduler.schedule({
			id: "second",
			signal: controller.signal,
			task: async () => "never",
		});

		expect(scheduler.waiting).toBe(1);
		controller.abort();
		await expect(second).rejects.toBeInstanceOf(RunCancelled);
		await first;
		expect(scheduler.waiting).toBe(0);
		expect(scheduler.active).toBe(0);
	});

	it("rejects immediately when the signal is already aborted", async () => {
		const scheduler = createRunScheduler(1);
		const controller = new AbortController();
		controller.abort();
		await expect(
			scheduler.schedule({
				id: "late",
				signal: controller.signal,
				task: async () => "never",
			}),
		).rejects.toBeInstanceOf(RunCancelled);
		expect(scheduler.active).toBe(0);
	});

	it("starts everything at once when the limit is zero", async () => {
		const scheduler = createRunScheduler(0);
		let active = 0;
		let peak = 0;
		await Promise.all(
			[0, 1, 2, 3].map((id) =>
				scheduler.schedule({
					id: String(id),
					signal: new AbortController().signal,
					task: async () => {
						active += 1;
						peak = Math.max(peak, active);
						await tick();
						active -= 1;
					},
				}),
			),
		);
		expect(peak).toBe(4);
	});
});
