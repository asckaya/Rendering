import { getEventListeners } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { run } from "../src/core/infra/exec.ts";

const directories: string[] = [];
const children = new Set<number>();
afterEach(async () => {
	for (const pid of children) {
		try {
			process.kill(pid, "SIGKILL");
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
		}
	}
	children.clear();
	// Windows may retain the directory handle briefly after process exit.
	for (const dir of directories.splice(0))
		await rm(dir, {
			recursive: true,
			force: true,
			maxRetries: 5,
			retryDelay: 50,
		});
});
function quote(value: string) {
	return process.platform === "win32"
		? `"${value}"`
		: `'${value.replaceAll("'", "'\\''")}'`;
}
async function script(source: string) {
	const cwd = await mkdtemp(join(tmpdir(), "rendering exec tests-"));
	directories.push(cwd);
	const path = join(cwd, "child program.cjs");
	await writeFile(path, source);
	return { cwd, command: `${quote(process.execPath)} ${quote(path)}` };
}
const wait = (ms: number) =>
	new Promise<void>((resolve) => setTimeout(resolve, ms));
async function grandchild(cwd: string) {
	for (let attempt = 0; attempt < 100; attempt++) {
		try {
			const pid = Number(await readFile(join(cwd, "child.pid"), "utf8"));
			if (!Number.isSafeInteger(pid) || pid <= 0)
				throw new Error("Invalid child PID");
			children.add(pid);
			return pid;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
			await wait(20);
		}
	}
	throw new Error("Child process did not become ready");
}
async function expectStopped(pid: number) {
	for (let attempt = 0; attempt < 100; attempt++) {
		try {
			process.kill(pid, 0);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
			children.delete(pid);
			return;
		}
		await wait(20);
	}
	throw new Error(`Grandchild ${pid} survived cancellation`);
}
const processTree = `const {spawn} = require('node:child_process');
const {writeFileSync} = require('node:fs');
const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {stdio:'ignore'});
writeFileSync('child.pid', String(child.pid));
setInterval(() => {}, 1000);`;

describe("command execution", () => {
	it("returns output on success", async () => {
		await expect(run("echo hello", { cwd: process.cwd() })).resolves.toContain(
			"hello",
		);
	});

	it("failures carry the exit code and the tail of the output", async () => {
		await expect(
			run("echo boom && exit 3", { cwd: process.cwd() }),
		).rejects.toThrow(/命令失败（3）：[\s\S]*boom/);
	});

	it("a timeout kills the whole process group and leaves no orphans", async () => {
		const input = await script(processTree);
		const started = Date.now();
		const stopped = expect(
			run(input.command, { cwd: input.cwd, timeoutMs: 2000 }),
		).rejects.toThrow(/超时/);
		const pid = await grandchild(input.cwd);
		await stopped;
		await expectStopped(pid);
		expect(Date.now() - started).toBeLessThan(7000);
	});
	it("preserves quoted executable and script paths with spaces and decodes UTF-8", async () => {
		const input = await script("console.log('东航 hello');");
		expect(await run(input.command, { cwd: input.cwd })).toContain(
			"东航 hello",
		);
	});
});

describe("command execution limits", () => {
	it("cancel kills the command and rejects", async () => {
		const input = await script(processTree);
		const controller = new AbortController();
		const started = Date.now();
		const running = run(input.command, {
			cwd: input.cwd,
			signal: controller.signal,
		});
		const stopped = expect(running).rejects.toThrow(/取消/);
		const pid = await grandchild(input.cwd);
		controller.abort();
		await stopped;
		await expectStopped(pid);
		expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
		expect(Date.now() - started).toBeLessThan(7000);
	});
	it("never starts a command when its signal was already cancelled", async () => {
		const input = await script(
			"require('node:fs').writeFileSync('started', 'yes')",
		);
		const controller = new AbortController();
		controller.abort();
		await expect(
			run(input.command, { cwd: input.cwd, signal: controller.signal }),
		).rejects.toThrow("取消");
		await expect(readFile(join(input.cwd, "started"))).rejects.toMatchObject({
			code: "ENOENT",
		});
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
