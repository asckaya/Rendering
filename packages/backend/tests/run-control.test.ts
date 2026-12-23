import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RenderingConfig } from "../src/core/config/spec.ts";
import { openDatabase } from "../src/core/run/database.ts";
import { RunCancelled } from "../src/core/run/errors.ts";
import type { ExpertAnswerer } from "../src/core/run/questions.ts";
import type { RunRecord } from "../src/core/run/run-store.ts";
import type { ActiveRun } from "../src/core/run/run-views.ts";
import { SqliteRunStore } from "../src/core/run/sqlite-run-store.ts";
import { serve } from "../src/modes/http/index.ts";
import { createRendering } from "../src/services/rendering-service.ts";

const control = vi.hoisted(() => ({
	executions: 0,
	release: [] as (() => void)[],
	abortable: true,
	inputs: [] as string[],
	targets: [] as string[],
	ask: false,
}));
vi.mock("../src/workflows/page/index.ts", async () => {
	const { defineWorkflow } = await import("../src/core/run/workflow.ts");
	const { step } = await import("../src/core/run/workflow-step.ts");
	const { initialPageState } = await import("../src/workflows/page/state.ts");
	return {
		pageWorkflow: (options: { target: string; answerer: ExpertAnswerer }) => {
			control.targets.push(options.target);
			return defineWorkflow({
				id: "page",
				title: "测试工作流",
				init: (input: string) => {
					control.inputs.push(input);
					return initialPageState();
				},
				steps: [
					step("hold", "等待测试完成", async ({ signal }) => {
						control.executions++;
						if (control.ask) {
							await options.answerer(
								{
									id: "test-question",
									title: "选择方向",
									questions: [
										{
											id: "style",
											label: "风格",
											type: "radio",
											required: true,
											options: ["简洁"],
										},
									],
								},
								{ step: "hold", ordinal: 1, signal },
							);
							return;
						}
						await new Promise<void>((resolve, reject) => {
							const aborted = () => reject(signal.reason);
							if (control.abortable)
								signal.addEventListener("abort", aborted, { once: true });
							control.release.push(() => {
								signal.removeEventListener("abort", aborted);
								resolve();
							});
							if (control.abortable && signal.aborted) aborted();
						});
					}),
				],
			});
		},
	};
});

const roots: string[] = [];
const cleanups: (() => Promise<void>)[] = [];
beforeEach(() => {
	control.executions = 0;
	control.release = [];
	control.abortable = true;
	control.inputs = [];
	control.targets = [];
	control.ask = false;
});
afterEach(async () => {
	for (const release of control.release) release();
	for (const close of cleanups.splice(0)) await close();
	for (const root of roots.splice(0))
		await rm(root, { recursive: true, force: true });
});
async function configuration(): Promise<RenderingConfig> {
	const root = await mkdtemp(join(tmpdir(), "rendering-control-"));
	roots.push(root);
	await mkdir(join(root, "workflows"));
	await mkdir(join(root, "config/design-systems/eastern"), { recursive: true });
	await writeFile(
		join(root, "workflows/page.yaml"),
		"id: page\ntitle: 测试\nsteps:\n  - { id: hold, title: 等待, kind: internal }\n",
	);
	return {
		rootDir: root,
		agentDir: join(root, "agent"),
		databasePath: join(root, "history.db"),
		workspaceRoot: join(root, "projects"),
		outDir: join(root, "out"),
		workflowDir: join(root, "workflows"),
		workflow: "page",
		skillRoots: [],
		skillPolicy: {
			namespace: "ceair",
			publisher: "rendering-ceair",
			ontologyFile: "ceair.yaml",
		},
		models: [],
		experts: [],
		rules: [],
		keepWorkspace: true,
		maxRepairRounds: 0,
		theme: "brand-blue",
		fontScale: "md",
		themeMode: "light",
		designSystem: "eastern",
		target: "static-html",
		browserConcurrency: 1,
		maxConcurrentRuns: 0,
		timeoutMs: 60_000,
		runtime: {
			id: "must-not-call-model",
			run() {
				throw new Error("测试不应调用模型");
			},
		},
	};
}
async function application() {
	const config = await configuration();
	const store = new SqliteRunStore(openDatabase(config.databasePath));
	const app = await createRendering({ config, store });
	cleanups.push(() => app.close());
	return { app, store, config };
}
function releaseFirst() {
	const release = control.release[0];
	assert(release, "测试工作流应已开始等待");
	release();
}

describe("real task control", () => {
	it("does not treat unowned history as an active process", async () => {
		const { app, store } = await application();
		store.create({
			id: "old-running",
			project: "old",
			input: "旧进程的任务",
			workflow: "page",
			startedAt: 1,
		});
		expect(app.activeRuns()).toEqual([]);
		expect(app.cancel("old-running")).toBe(false);
		expect(store.get("old-running")?.status).toBe("running");
	});

	it("tracks another worker's live lease and cancellation only for the owning user", async () => {
		const { app, config } = await application();
		const remote = new SqliteRunStore(openDatabase(config.databasePath));
		cleanups.push(async () => remote.close());
		const now = Date.now();
		for (const id of ["expired", "remote"]) {
			remote.create({
				id,
				project: id,
				userId: "alice",
				input: "页面",
				workflow: "page",
				startedAt: now,
			});
			expect(
				remote.claim(
					id,
					"other-worker",
					30000,
					id === "expired" ? now - 31000 : now,
				),
			).toBe(true);
		}
		expect(app.activeRuns("bob")).toEqual([]);
		expect(app.activeRuns("alice")).toEqual([
			{
				id: "remote",
				project: "remote",
				userId: "alice",
				status: "running",
				cancelRequested: false,
			},
		]);
		expect(app.cancel("remote", "bob")).toBe(false);
		expect(app.cancel("remote", "alice")).toBe(true);
		expect(app.activeRuns("alice")[0]?.cancelRequested).toBe(true);
		remote.cancel("remote", { endedAt: now + 1, error: "停止" });
		expect(app.activeRuns()).toEqual([]);
	});

	it("a run that fails or is cancelled still records how long it took", async () => {
		const { store } = await application();
		store.create({
			id: "failed",
			project: "demo",
			workflow: "page",
			input: "失败的任务",
			startedAt: 1_000,
		});
		store.fail("failed", { endedAt: 4_500, error: "模型网关不可达" });
		store.create({
			id: "cancelled",
			project: "demo",
			workflow: "page",
			input: "取消的任务",
			startedAt: 2_000,
		});
		store.cancel("cancelled", { endedAt: 3_000, error: "运行已取消" });

		// The transcript prints the duration of a finished run; a terminal run without one reads
		// as still running.
		expect(store.get("failed")).toMatchObject({
			status: "failed",
			endedAt: 4_500,
			durationMs: 3_500,
		});
		expect(store.get("cancelled")).toMatchObject({
			status: "cancelled",
			durationMs: 1_000,
		});
	});

	it("cancelling a running task waits for the workflow and keeps cancelRequested meanwhile", async () => {
		const { app, store } = await application();
		control.abortable = false;
		const run = app.run("设计页面", { project: "demo" });
		const result = run.result.catch((error: unknown) => error);
		await expect.poll(() => control.executions).toBe(1);
		expect(app.activeRuns()).toEqual([
			{
				id: run.id,
				project: "demo",
				userId: "default",
				status: "running",
				cancelRequested: false,
			},
		]);
		expect(app.cancel(run.id)).toBe(true);
		expect(app.activeRuns()[0]?.cancelRequested).toBe(true);
		expect(store.get(run.id)?.status).toBe("running");
		releaseFirst();
		expect(await result).toBeInstanceOf(RunCancelled);
		expect(store.get(run.id)?.status).toBe("cancelled");
		expect(app.activeRuns()).toEqual([]);
		expect(app.cancel(run.id)).toBe(false);
	});

	it("cancelling a queued item settles immediately and it never executes when its turn comes", async () => {
		const { app, store } = await application();
		const first = app.run("第一轮", { project: "same" });
		await expect.poll(() => control.executions).toBe(1);
		const queued = app.run("第二轮", { project: "same" });
		const result = queued.result.catch((error: unknown) => error);
		expect(app.activeRuns().find((run) => run.id === queued.id)?.status).toBe(
			"queued",
		);
		expect(store.get(queued.id)?.status).toBe("queued");
		expect(app.cancel(queued.id)).toBe(true);
		expect(await result).toBeInstanceOf(RunCancelled);
		expect(store.get(queued.id)?.status).toBe("cancelled");
		expect(
			(await Array.fromAsync(queued.events)).map((event) => event.type),
		).toEqual(["run:queued", "run:cancelled"]);
		expect(control.executions).toBe(1);
		releaseFirst();
		await first.result;
		await new Promise<void>((resolve) => setImmediate(resolve));
		expect(control.executions).toBe(1);
		expect(app.activeRuns()).toEqual([]);
	});

	it("per-run options survive, and closing the service cancels and waits for real exit", async () => {
		const { app } = await application();
		const run = app.run("页面", {
			task: { target: "react-vite", instructions: ["支持键盘访问"] },
		});
		const result = run.result.catch((error: unknown) => error);
		await expect.poll(() => control.executions).toBe(1);
		expect(control.targets).toEqual(["react-vite"]);
		expect(control.inputs[0]).toContain("支持键盘访问");
		await app.close();
		expect(await result).toBeInstanceOf(RunCancelled);
		expect(app.activeRuns()).toEqual([]);
	});

	it("pins a project while its run is active but refuses to move the directory", async () => {
		const { app } = await application();
		const run = app.run("运行中的页面", { project: "live" });
		const result = run.result.catch((error: unknown) => error);
		await expect.poll(() => control.executions).toBe(1);

		expect(await app.updateProject("live", { pinned: true })).toMatchObject({
			slug: "live",
			pinned: true,
		});
		await expect(app.updateProject("live", { name: "改名" })).rejects.toThrow(
			"项目中有任务正在执行",
		);

		await app.close();
		expect(await result).toBeInstanceOf(RunCancelled);
	});

	it("deleting a project stops its live run before removing the history and files", async () => {
		const { app, store, config } = await application();
		const run = app.run("删除中的页面", { project: "demo" });
		const result = run.result.catch((error: unknown) => error);
		await expect.poll(() => control.executions).toBe(1);

		expect(await app.deleteProject("demo")).toEqual({ runs: 1 });
		expect(await result).toBeInstanceOf(RunCancelled);
		expect(store.get(run.id)).toBeUndefined();
		expect(
			existsSync(join(config.workspaceRoot, "users", "default", "demo")),
		).toBe(false);
	});

	it("cancelling while awaiting answers clears the questions so the old form can no longer be submitted", async () => {
		const { app, store } = await application();
		control.ask = true;
		const run = app.run("需要澄清的设计");
		const result = run.result.catch((error: unknown) => error);
		await expect.poll(() => app.pendingQuestion(run.id)).toBeDefined();
		expect(app.cancel(run.id)).toBe(true);
		expect(await result).toBeInstanceOf(RunCancelled);
		expect(app.pendingQuestion(run.id)).toBeUndefined();
		expect(app.answer(run.id, { style: "简洁" })).toBe(false);
		expect(store.get(run.id)?.status).toBe("cancelled");
		expect(
			(await Array.fromAsync(run.events)).filter(
				(event) => event.type === "run:cancelled",
			),
		).toHaveLength(1);
	});

	it("closing during workspace creation waits for cleanup and the task never reaches the executor", async () => {
		const { app } = await application();
		const run = app.run("立即关闭");
		const result = run.result.catch((error: unknown) => error);
		const path = app.configuration().databasePath;
		await app.close();
		expect(await result).toBeInstanceOf(RunCancelled);
		expect(control.executions).toBe(0);
		const history = new SqliteRunStore(openDatabase(path));
		expect(history.get(run.id)?.status).toBe("cancelled");
		history.close();
	});
});

describe("HTTP subscription and run lifecycle", () => {
	it("a dropped SSE still allows lookup and cancel by runId, and writes require auth", async () => {
		const config = await configuration();
		const server = await serve({ config, port: 0 });
		cleanups.push(() => server.close());
		const response = await fetch(`${server.url}/runs`, {
			method: "POST",
			headers: {
				Authorization: `Bearer ${server.token}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				input: "页面",
				project: "demo",
				options: { target: "react-vite" },
			}),
		});
		expect(response.status).toBe(200);
		if (!response.body) throw new Error("未返回 SSE 事件流");
		const reader = response.body.getReader();
		let id: string | undefined;
		const text = new TextDecoder();
		let pending = "";
		while (!id) {
			const chunk = await reader.read();
			if (chunk.done) throw new Error("SSE 在确认运行 id 前结束");
			pending += text.decode(chunk.value, { stream: true });
			const frames = pending.split("\n\n");
			pending = frames.pop() ?? "";
			for (const frame of frames) {
				assert(frame.startsWith("data: "), "后端 SSE 帧应携带 JSON data");
				const event: unknown = JSON.parse(frame.slice(6));
				if (
					typeof event === "object" &&
					event !== null &&
					"type" in event &&
					event.type === "run:id" &&
					"id" in event &&
					typeof event.id === "string"
				)
					id = event.id;
			}
		}
		await expect.poll(() => control.executions).toBe(1);
		await reader.cancel();
		const active = (await (
			await fetch(`${server.url}/runs/active`, {
				headers: { Authorization: `Bearer ${server.token}` },
			})
		).json()) as {
			runs: ActiveRun[];
		};
		const session = (await (
			await fetch(`${server.url}/session`, {
				headers: { Authorization: `Bearer ${server.token}` },
			})
		).json()) as { user: { id: string } };
		expect(active.runs).toEqual([
			{
				id,
				project: "demo",
				userId: session.user.id,
				status: "running",
				cancelRequested: false,
			},
		]);
		expect(
			(await fetch(`${server.url}/runs/${id}/cancel`, { method: "POST" }))
				.status,
		).toBe(401);
		expect(
			(
				await fetch(`${server.url}/runs/${id}/cancel`, {
					method: "POST",
					headers: { Authorization: `Bearer ${server.token}` },
				})
			).status,
		).toBe(202);
		await expect
			.poll(
				async () =>
					(
						(await (
							await fetch(`${server.url}/runs/${id}`, {
								headers: { Authorization: `Bearer ${server.token}` },
							})
						).json()) as {
							record: RunRecord;
						}
					).record.status,
			)
			.toBe("cancelled");
		const after = (await (
			await fetch(`${server.url}/runs/active`, {
				headers: { Authorization: `Bearer ${server.token}` },
			})
		).json()) as {
			runs: ActiveRun[];
		};
		expect(after.runs).toEqual([]);
		expect(
			(
				await fetch(`${server.url}/runs/${id}/cancel`, {
					method: "POST",
					headers: { Authorization: `Bearer ${server.token}` },
				})
			).status,
		).toBe(409);
	});
});
