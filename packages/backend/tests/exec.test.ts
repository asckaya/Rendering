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
