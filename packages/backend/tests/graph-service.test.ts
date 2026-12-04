import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RenderingConfig } from "../src/core/config/spec.ts";
import * as browserChecks from "../src/core/infra/browser-checks.ts";
import { openDatabase } from "../src/core/run/database.ts";
import { RunCancelled } from "../src/core/run/errors.ts";
import type { RenderingEvent } from "../src/core/run/event-bus.ts";
import { SqliteRunStore } from "../src/core/run/sqlite-run-store.ts";
import { createRendering } from "../src/services/rendering-service.ts";
import { readJournal, saveJournal } from "../src/services/run-journal.ts";
import { saveTaskAttachment } from "../src/services/task-attachments.ts";
import { TEST_EXPERTS } from "./fixtures/experts.ts";

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
	try {
		for (const close of cleanup.splice(0).reverse()) await close();
	} finally {
		vi.restoreAllMocks();
	}
});
async function application(toolEvents = 0, delayMs = 0, timeoutMs = 10_000) {
	const root = await mkdtemp(join(tmpdir(), "rendering-graph-service-"));
	cleanup.push(() => rm(root, { recursive: true, force: true }));
	await mkdir(join(root, "workflows"));
	await mkdir(join(root, "config/design-systems/eastern"), { recursive: true });
	await writeFile(
		join(root, "workflows/adaptive-page.yaml"),
		"id: adaptive-page\ntitle: 人工确认\nengine: langgraph\napprovalBefore: implement\nsteps:\n  - {id: plan, title: 计划, kind: internal}\n  - {id: brief, title: 需求, kind: internal}\n  - {id: implement, title: 实现, kind: agent, role: page-designer}\n  - {id: compose, title: 合成, kind: internal}\n  - {id: deliver, title: 交付, kind: deliver}\n",
	);
	let calls = 0;
	const prompts: string[] = [];
	const config: RenderingConfig = {
		rootDir: root,
		agentDir: join(root, "agent"),
		databasePath: join(root, "runs.sqlite"),
		workspaceRoot: join(root, "projects"),
		outDir: join(root, "out"),
		workflowDir: join(root, "workflows"),
		workflow: "adaptive-page",
		skillRoots: [],
		skillPolicy: {
			namespace: "ceair",
			publisher: "rendering-ceair",
			ontologyFile: "ceair.yaml",
		},
		models: [],
		experts: TEST_EXPERTS.map((expert) => ({
			...expert,
			skills: [],
			model: "controlled",
		})),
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
		timeoutMs,
		runtime: {
			id: "controlled",
			async *run(request) {
				calls++;
				prompts.push(request.prompt);
				if (delayMs)
					await new Promise((resolve) => setTimeout(resolve, delayMs));
				for (let i = 0; i < toolEvents; i++)
					yield { type: "tool" as const, name: "read" };
				yield {
					type: "delta",
					text: "<!doctype html><html><body><h1>预算</h1></body></html>",
				};
			},
		},
	};
	const store = new SqliteRunStore(openDatabase(config.databasePath));
	const app = await createRendering({ config, store });
	cleanup.push(() => app.close());
	return { app, root, config, store, calls: () => calls, prompts };
}

describe("graph through the application service", () => {
	it("publishes an honest code revision with assets and memory while keeping its parent immutable", async () => {
		// This service test verifies revision persistence, not Chrome performance.
		// Real rendering stays covered by the browser adaptation integration tests.
		const browser = vi
			.spyOn(browserChecks, "runBrowserChecks")
			.mockImplementation(async (input) => {
				expect(await readFile(join(input.root, input.entry), "utf8")).toContain(
					"预算修订",
				);
				return [
					{
						check: "受控浏览器检查",
						level: "warn",
						message: "受控测试结果，未执行真实浏览器验收",
					},
				];
			});
		const { app, root, store, calls } = await application();
		const reference = await saveTaskAttachment(root, "default", {
			name: "requirements.html",
			content: Buffer.from("<h1>保留预算和审批记录</h1>").toString("base64"),
		});
		const original = app.run("财务工作台，保留审批记录", {
			project: "manual-revision",
			task: { attachmentIds: [reference.id] },
		});
		const consume = (async () => {
			for await (const event of original.events) {
				if (event.type === "question:asked")
					app.answer(original.id, { decision: "确认" }, event.formId);
			}
		})();
		await original.result;
		await consume;
		const parent = await app.artifacts.readRun(original.id, "page.html");
		const revision = app.revise(original.id, {
			text: "修复状态显示，保留此前模块",
			files: [
				{
					name: "page.html",
					kind: "html",
					contents:
						"<!doctype html><html><body><h1>预算修订</h1><p>审批记录</p></body></html>",
				},
				{ name: "assets/note.txt", kind: "asset", contents: "真实资源" },
			],
		});
		const events: RenderingEvent[] = [];
		const drain = (async () => {
			for await (const event of revision.events) events.push(event);
		})();
		await revision.result;
		await drain;
		expect(browser).toHaveBeenCalledTimes(1);
		expect(
			Buffer.from(
				await app.artifacts.readRun(revision.id, "report.md"),
			).toString(),
		).toContain("受控测试结果，未执行真实浏览器验收");
		expect(calls()).toBe(1);
		expect(store.get(revision.id)?.workflow).toBe("code-revision");
		expect(store.get(revision.id)?.status).toBe("done");
		expect(events.some((event) => event.type === "agent:tool")).toBe(false);
		expect(
			Buffer.from(
				await app.artifacts.readRun(revision.id, "assets/note.txt"),
			).toString(),
		).toBe("真实资源");
		expect(
			Buffer.from(
				await app.artifacts.readRun(revision.id, "page.html"),
			).toString(),
		).toContain("预算修订");
		expect(await app.artifacts.readRun(original.id, "page.html")).toEqual(
			parent,
		);
		expect((await app.load(revision.id))?.conversation?.turns).toHaveLength(2);
		await writeFile(
			join(root, "workflows/adaptive-page.yaml"),
			"id: adaptive-page\ntitle: 接续静态资源\nengine: langgraph\napprovalBefore: implement\nsteps:\n  - {id: plan, title: 计划, kind: internal}\n  - {id: baseline, title: 恢复资源, kind: internal}\n  - {id: brief, title: 需求, kind: internal}\n  - {id: implement, title: 实现, kind: agent, role: page-designer}\n  - {id: compose, title: 合成, kind: internal}\n  - {id: deliver, title: 交付, kind: deliver}\n",
		);
		const continuation = app.run("接着增加导出，不删除审批记录", {
			project: "manual-revision",
		});
		const consumeNext = (async () => {
			for await (const event of continuation.events)
				if (event.type === "question:asked")
					app.answer(continuation.id, { decision: "确认" }, event.formId);
		})();
		await continuation.result;
		await consumeNext;
		expect(
			Buffer.from(
				await app.artifacts.readRun(continuation.id, "app/assets/note.txt"),
			).toString(),
		).toBe("真实资源");
		expect((await app.load(continuation.id))?.conversation?.turns).toHaveLength(
			3,
		);
		expect(calls()).toBe(2);
		expect(
			(await app.load(continuation.id))?.conversation?.task?.attachmentIds,
		).toEqual([reference.id]);
		expect(
			app
				.history()
				.filter((run) =>
					[original.id, revision.id, continuation.id].includes(run.id),
				)
				.every((run) => run.threadId === original.id),
		).toBe(true);
		expect(
			await readFile(
				join(
					root,
					"projects/users/default/manual-revision/.runs",
					continuation.id,
					"attachments",
					reference.id,
					"text.txt",
				),
				"utf8",
			),
		).toContain("保留预算和审批记录");
		expect(
			await readFile(
				join(root, ".rendering/runs", revision.id, "artifacts/revision.json"),
				"utf8",
			),
		).toContain(original.id);
		expect(() =>
			app.revise(original.id, {
				text: "越界",
				files: [{ name: "../page.html", kind: "html", contents: "x" }],
			}),
		).toThrow("非法");
	});

	it("allows timeoutMs zero to run until completion without an immediate timer abort", async () => {
		const { app, store } = await application(0, 40, 0);
		const run = app.run("不设置总时限", { project: "no-deadline" });
		const consume = (async () => {
			for await (const event of run.events) {
				if (event.type === "question:asked")
					expect(app.answer(run.id, { decision: "确认" }, event.formId)).toBe(
						true,
					);
			}
		})();
		await run.result;
		await consume;
		expect(store.get(run.id)?.status).toBe("done");
	});
	it("removes a paused task's node caps durably and expired total deadline without rerunning completed work or automatically calling the model", async () => {
		const { app, root, config, store, calls } = await application(2, 30);
		await writeFile(
			join(root, "workflows/adaptive-page.yaml"),
			"id: adaptive-page\ntitle: 节点配额恢复\nengine: langgraph\nsteps:\n  - {id: plan, title: 计划, kind: internal}\n  - {id: brief, title: 需求, kind: internal}\n  - {id: implement, title: 实现, kind: agent, role: page-designer, budget: {maxTools: 1}}\n  - {id: compose, title: 合成, kind: internal}\n  - {id: deliver, title: 交付, kind: deliver}\n",
		);
		const run = app.run("财务工作台", { project: "limits" });
		const interrupted = run.result.catch((error: unknown) => error);
		void (async () => {
			for await (const event of run.events) void event;
		})();
		await expect.poll(() => store.get(run.id)?.status).toBe("paused");
		expect(calls()).toBe(1);
		const saved = await readJournal(store, run.id);
		if (!saved) throw new Error("Missing checkpoint journal");
		await saveJournal(store, { ...saved, activeMs: config.timeoutMs + 1 });
		await app.removeExecutionLimits(run.id);
		expect((await readJournal(store, run.id))?.runTimeoutDisabled).toBe(true);
		expect(calls()).toBe(1);
		expect(
			store.events(run.id).some((event) => event.type === "run:limits"),
		).toBe(true);
		await app.close();
		await interrupted;
		const secondStore = new SqliteRunStore(openDatabase(config.databasePath));
		const reopened = await createRendering({ config, store: secondStore });
		cleanup.push(() => reopened.close());
		const formId = reopened.pendingQuestion(run.id)?.formId;
		expect(formId).toBeDefined();
		expect(reopened.answer(run.id, { decision: "重试" }, formId)).toBe(true);
		await expect
			.poll(() => secondStore.get(run.id)?.status, { timeout: 3000 })
			.toBe("done");
		expect(calls()).toBe(2);
		expect(
			secondStore
				.events(run.id)
				.filter(
					(event) => event.type === "step:start" && event.step === "plan",
				),
		).toHaveLength(1);
		await expect(reopened.removeExecutionLimits(run.id)).rejects.toThrow(
			"暂停",
		);
	});

	it("publishes a pending form, accepts one answer, appends notes and delivers an immutable result", async () => {
		const { app, root, store, calls, prompts } = await application();
		const run = app.run("财务预算，保留审批记录", { project: "finance" });
		const events: RenderingEvent[] = [];
		const consume = (async () => {
			for await (const event of run.events) {
				events.push(event);
				if (event.type !== "question:asked") continue;
				expect(calls()).toBe(0);
				expect(app.pendingQuestion(run.id)?.formId).toBe(event.formId);
				expect(
					app.validateAnswer(run.id, { decision: "无" }, event.formId)?.code,
				).toBe("INVALID_ANSWER");
				expect(
					app.validateAnswer(run.id, { decision: "确认" }, "old-card")?.code,
				).toBe("STALE_QUESTION");
				expect(
					app.validateAnswer(run.id, { decision: "修改方案" }, event.formId)
						?.message,
				).toContain("修改意见");
				expect(app.pendingQuestion(run.id)?.formId).toBe(event.formId);

				expect(
					app.answer(run.id, { decision: "确认", notes: "再增加导出" }),
				).toBe(true);
				expect(app.answer(run.id, { decision: "确认" })).toBe(false);
			}
		})();
		const outcome = await run.result;
		await consume;
		expect(calls()).toBe(1);
		expect(prompts[0]).toContain("保留审批记录");
		expect(prompts[0]).toContain("再增加导出");
		expect(outcome.result.state.clarifications).toHaveLength(1);
		expect(store.get(run.id)?.status).toBe("done");
		expect(events.filter((event) => event.type === "run:done")).toHaveLength(1);
		expect(
			await readFile(
				join(root, ".rendering", "runs", run.id, "artifacts/page.html"),
				"utf8",
			),
		).toContain("预算");
		expect(app.activeRuns()).toEqual([]);
	});

	it("stops at rejection and never invokes the implementer or emits success", async () => {
		const { app, store, calls } = await application();
		const run = app.run("财务工作台");
		const result = run.result.catch((error: unknown) => error);
		const events: RenderingEvent[] = [];
		for await (const event of run.events) {
			events.push(event);
			if (event.type === "question:asked")
				app.answer(run.id, { decision: "停止" });
		}
		expect(await result).toBeInstanceOf(RunCancelled);
		expect(calls()).toBe(0);
		expect(store.get(run.id)?.status).toBe("cancelled");
		expect(events.some((event) => event.type === "run:done")).toBe(false);
	});
	it("remembers requirements and answers across turns and a service restart, while a new conversation is isolated", async () => {
		const { app, config, store, prompts } = await application();
		const first = app.run("预算总览与审批记录", {
			project: "finance",
			task: { instructions: ["所有金额使用万元"] },
		});
		const consume = async (
			service: Awaited<ReturnType<typeof createRendering>>,
			run: ReturnType<typeof service.run>,
			notes = "",
		) => {
			const drain = (async () => {
				for await (const event of run.events)
					if (event.type === "question:asked")
						service.answer(run.id, { decision: "确认", notes });
			})();
			const result = await run.result;
			await drain;
			return result;
		};
		await consume(app, first, "保留部门筛选");
		expect(store.get(first.id)?.status).toBe("done");
		await app.close();
		const secondStore = new SqliteRunStore(openDatabase(config.databasePath));
		const reopened = await createRendering({ config, store: secondStore });
		cleanup.push(() => reopened.close());
		const second = reopened.run("在刚才页面增加导出按钮", {
			project: "finance",
		});
		await consume(reopened, second);
		expect(prompts[1]).toContain("预算总览与审批记录");
		expect(prompts[1]).toContain("保留部门筛选");
		expect(prompts[1]).toContain("所有金额使用万元");
		expect(prompts[1]).toContain("在刚才页面增加导出按钮");
		const view = await reopened.load(second.id);
		expect(view?.conversation?.turns.map((turn) => turn.id)).toEqual([
			first.id,
			second.id,
		]);
		const separate = reopened.run("做一个新的服务页面", {
			project: "finance",
			task: { conversation: "new" },
		});
		await consume(reopened, separate);
		expect(prompts[2]).not.toContain("保留部门筛选");
		expect(
			(await reopened.load(separate.id))?.conversation?.turns,
		).toHaveLength(1);
		const other = reopened.run("接续", {
			project: "another",
			task: { parentRunId: second.id },
		});
		await expect(other.result).rejects.toThrow("不属于当前项目");
	});

	it("recovers a parked form after restart with its original experts and never reruns completed stages", async () => {
		const { app, root, config, store, calls } = await application();
		const run = app.run("财务预算工作台", { project: "resume" });
		const oldResult = run.result.catch((error: unknown) => error);
		await expect.poll(() => store.get(run.id)?.status).toBe("paused");
		await expect.poll(() => app.pendingQuestion(run.id)).toBeDefined();
		const formId = app.pendingQuestion(run.id)?.formId;
		expect(() => app.run("不要丢掉之前需求", { project: "resume" })).toThrow(
			"人工确认",
		);
		await app.close();
		await oldResult;
		await writeFile(
			join(root, "workflows/adaptive-page.yaml"),
			"changed after pause",
		);
		const secondStore = new SqliteRunStore(openDatabase(config.databasePath));
		const reopened = await createRendering({
			config: { ...config, experts: [] },
			store: secondStore,
		});
		cleanup.push(() => reopened.close());
		expect(secondStore.get(run.id)?.status).toBe("paused");
		expect(reopened.activeRuns()).toEqual([]);
		expect(reopened.answer(run.id, { decision: "确认" }, "outdated-form")).toBe(
			false,
		);
		expect(
			reopened.answer(
				run.id,
				{ decision: "确认", notes: "继续保留预算模块" },
				formId,
			),
		).toBe(true);
		expect(reopened.answer(run.id, { decision: "确认" }, formId)).toBe(false);
		await expect
			.poll(() => secondStore.get(run.id)?.status, { timeout: 3000 })
			.toBe("done");
		expect(calls()).toBe(1);
		const events = secondStore.events(run.id);
		for (const id of ["plan", "brief", "implement"])
			expect(
				events.filter(
					(event) => event.type === "step:start" && event.step === id,
				),
			).toHaveLength(1);
	});
	it("restores immutable real source files for the next turn and excludes dependency and credential files from export", async () => {
		const { app, config } = await application();
		let rounds = 0;
		await app.configure({
			...config,
			runtime: {
				id: "source-memory",
				async *run(request) {
					if (!request.cwd) throw new Error("测试需要隔离工作目录");
					const path = join(request.cwd, "src/design/custom.tsx");
					if (rounds > 0)
						expect(await readFile(path, "utf8")).toBe(
							"export const budget = 1;",
						);
					await mkdir(join(path, ".."), { recursive: true });
					await writeFile(
						path,
						rounds++ === 0
							? "export const budget = 1;"
							: "export const budget = 2;",
					);
					await mkdir(join(request.cwd, "node_modules/ignored"), {
						recursive: true,
					});
					await writeFile(
						join(request.cwd, "node_modules/ignored/large.js"),
						"not exported",
					);
					await writeFile(join(request.cwd, ".env"), "EXAMPLE=not-exported");
					yield {
						type: "delta",
						text: "<!doctype html><html><body><h1>预算</h1></body></html>",
					};
				},
			},
		});
		const execute = async (input: string) => {
			const run = app.run(input, { project: "source" });
			const drain = (async () => {
				for await (const event of run.events)
					if (event.type === "question:asked")
						app.answer(run.id, { decision: "确认" }, event.formId);
			})();
			const outcome = await run.result;
			await drain;
			return outcome;
		};
		const first = await execute("初始预算页面");
		const second = await execute("继续调整预算代码");
		expect(
			(
				await app.artifacts.readRun(first.id, "source/src/design/custom.tsx")
			).toString(),
		).toBe("export const budget = 1;");
		expect(
			(
				await app.artifacts.readRun(second.id, "source/src/design/custom.tsx")
			).toString(),
		).toBe("export const budget = 2;");
		const manifest = await app.artifacts.runManifest(second.id);
		expect(
			manifest.artifacts.some((file) => /node_modules|\.env/.test(file.name)),
		).toBe(false);
	});
});
