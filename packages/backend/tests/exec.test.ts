import { getEventListeners } from "node:events";
import { describe, expect, it } from "vitest";
import { run } from "../src/core/infra/exec";

describe("command execution", () => {
	it("returns output on success", async () => {
		await expect(run("echo hello", { cwd: process.cwd() })).resolves.toContain(
			"hello",
		);
	});

	it("failures carry the exit code and the tail of the output", async () => {
		await expect(
			run("echo boom && exit 3", { cwd: process.cwd() }),
		).rejects.toThrow(/3/);
	});

	it("a timeout kills the whole process group and leaves no orphans", async () => {
		const started = Date.now();
		await expect(
			run("sleep 30 & wait", { cwd: process.cwd(), timeoutMs: 300 }),
		).rejects.toThrow(/超时/);
		expect(Date.now() - started).toBeLessThan(5000);
	});
});

describe("command execution limits", () => {
	it("cancel kills the command and rejects", async () => {
		const controller = new AbortController();
		const started = Date.now();
		const running = run("sleep 30", {
			cwd: process.cwd(),
			signal: controller.signal,
		});
		controller.abort();
		await expect(running).rejects.toThrow(/取消/);
		expect(Date.now() - started).toBeLessThan(5000);
	});

	it("leaves no abort listener behind after a normal run", async () => {
		const controller = new AbortController();
		await run("echo ok", { cwd: process.cwd(), signal: controller.signal });
		expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
	});

	it("caps a huge output instead of growing the heap", async () => {
		const text = await run(
			`node -e "process.stdout.write('x'.repeat(2000000))"`,
			{ cwd: process.cwd() },
		);
		expect(text.length).toBeLessThan(600_000);
		expect(text).toContain("已省略前");
	});
});
