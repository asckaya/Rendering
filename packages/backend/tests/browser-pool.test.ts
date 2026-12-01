import { describe, expect, it } from "vitest";
import { createBrowserPool } from "../src/core/infra/browser-pool.ts";

const tick = (ms = 5) =>
	new Promise<void>((resolve) => setTimeout(resolve, ms));

describe("browser pool", () => {
	it("runs at most its size at once and queues the rest", async () => {
		const pool = createBrowserPool(2);
		let active = 0;
		let peak = 0;
		const order: number[] = [];
		await Promise.all(
			[1, 2, 3, 4, 5].map((id) =>
				pool.run(async () => {
					active += 1;
					peak = Math.max(peak, active);
					order.push(id);
					await tick();
					active -= 1;
				}),
			),
		);

		expect(peak).toBe(2);
		expect(order).toEqual([1, 2, 3, 4, 5]);
	});

	it("keeps the order tasks arrived in", async () => {
		const pool = createBrowserPool(1);
		const order: number[] = [];
		await Promise.all(
			[0, 1, 2].map((id) =>
				pool.run(async () => {
					order.push(id);
					await tick(1);
				}),
			),
		);
		expect(order).toEqual([0, 1, 2]);
	});

	it("never drops below one browser", () => {
		expect(createBrowserPool(0).size).toBe(1);
		expect(createBrowserPool(3).size).toBe(3);
	});
});
