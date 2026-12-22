import { afterEach, describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RenderingConfig } from "../src/core/config/spec.ts";
import { openDatabase } from "../src/core/run/database.ts";
import { createEventBus } from "../src/core/run/event-bus.ts";
import { SqliteRunStore } from "../src/core/run/sqlite-run-store.ts";
import { createRendering } from "../src/services/rendering-service.ts";
import { createQuestionDesk } from "../src/services/run-questions.ts";
import { TEST_EXPERTS } from "./fixtures/experts.ts";

/**
 * Two workers on one database: the second gets a different worker id and never reclaims the first
 * worker's lease. Answers must cross the process boundary as events.
 */
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
	for (const close of cleanup.splice(0).reverse()) await close();
});

async function configFor() {
	const root = await mkdtemp(join(tmpdir(), "rendering-cross-worker-"));
	cleanup.push(() => rm(root, { recursive: true, force: true }));
	await mkdir(join(root, "workflows"));
	await mkdir(join(root, "config/design-systems/eastern"), { recursive: true });
	await writeFile(
		join(root, "workflows/adaptive-page.yaml"),
		"id: adaptive-page\ntitle: 跨进程确认\nengine: langgraph\napprovalBefore: implement\nsteps:\n  - {id: plan, title: 计划, kind: internal}\n  - {id: brief, title: 需求, kind: internal}\n  - {id: implement, title: 实现, kind: agent, role: page-designer}\n  - {id: compose, title: 合成, kind: internal}\n  - {id: deliver, title: 交付, kind: deliver}\n",
	);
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
		timeoutMs: 10_000,
		runtime: {
			id: "controlled",
			async *run() {
				yield {
					type: "delta",
					text: "<!doctype html><html><body><h1>预算</h1></body></html>",
				};
			},
		},
	};
	return config;
}

/** Boots one worker slot; the id is what the real cluster passes through the environment. */
async function worker(config: RenderingConfig, id: string) {
	const previous = process.env.RENDERING_WORKER_ID;
	process.env.RENDERING_WORKER_ID = id;
	try {
		const store = new SqliteRunStore(openDatabase(config.databasePath));
		const service = await createRendering({ config, store });
		cleanup.push(() => service.close());
		return service;
	} finally {
		if (previous === undefined) delete process.env.RENDERING_WORKER_ID;
		else process.env.RENDERING_WORKER_ID = previous;
	}
}

describe("answers across workers", () => {
	it("closes skipped forms and can recover answers beyond the latest 20 events", async () => {
		const store = new SqliteRunStore(openDatabase(":memory:"));
		try {
			const runId = "task";
			store.create({
				id: runId,
				project: "test",
				input: "run",
				workflow: "page",
				startedAt: Date.now(),
			});
			const bus = createEventBus();
			bus.subscribe((event) => store.appendEvent(runId, event));
			const desk = createQuestionDesk({ store, timeoutMs: 15 });
			const form = {
				id: "title",
				title: "页面名称",
				questions: [
					{
						id: "title",
						label: "标题",
						type: "text" as const,
						options: [],
						required: true,
					},
				],
			};
			const pending = desk.ask({
				runId,
				form,
				signal: new AbortController().signal,
				bus,
			});
			expect(store.pendingQuestion(runId)?.form).toEqual(form);
			expect(await pending).toBeUndefined();
			expect(store.pendingQuestion(runId)).toBeUndefined();
			for (let index = 0; index < 25; index++) {
				const formId = `form-${index}`;
				bus.emit({
					type: "question:asked",
					formId,
					form: form.id,
					title: form.title,
					questions: form.questions,
				});
				bus.emit({
					type: "question:answered",
					formId,
					answers: { title: formId },
				});
			}
			expect(store.pendingQuestion(runId)).toBeUndefined();
			expect(store.answerTo(runId, "form-0")).toEqual({ title: "form-0" });
		} finally {
			store.close();
		}
	});

	it("keeps repeated expert forms separate from approvals and rejects a stale answer on a different worker", async () => {
		const config = await configFor();
		const received: string[] = [];
		const settings: RenderingConfig = {
			...config,
			runtime: {
				id: "controlled",
				async *run(request) {
					if (!request.ask) throw new Error("missing ask");
					const form = {
						id: "design-approval-0",
						title: "版式",
						questions: [
							{
								id: "decision",
								type: "text" as const,
								label: "偏好",
								options: [],
								required: true,
							},
						],
					};
					for (let n = 0; n < 2; n++) {
						const answer = await request.ask(form);
						if (answer?.decision) received.push(answer.decision);
					}
					yield {
						type: "delta",
						text: "<!doctype html><html><body><h1>预算</h1></body></html>",
					};
				},
			},
		};
		const owner = await worker(settings, "0");
		const remote = await worker(settings, "1");
		const run = owner.run("预算工作台", { project: "multiple" });
		const forms: string[] = [];
		for await (const event of run.events) {
			if (event.type !== "question:asked") continue;
			forms.push(event.formId);
			if (forms.length === 1) {
				expect(remote.answer(run.id, { decision: "确认" }, event.formId)).toBe(
					true,
				);
				continue;
			}
			expect(event.formId.startsWith("expert-implement-")).toBe(true);
			if (forms.length === 3)
				expect(remote.answer(run.id, { decision: "错误" }, forms[1])).toBe(
					false,
				);
			expect(
				remote.answer(
					run.id,
					{ decision: forms.length === 2 ? "修改方案" : "双列" },
					event.formId,
				),
			).toBe(true);
		}
		await run.result;
		expect(new Set(forms).size).toBe(3);
		expect(received).toEqual(["修改方案", "双列"]);
	});

	it("accepts the answer on another worker and resumes the owner once", async () => {
		const config = await configFor();
		const first = await worker(config, "0");
		const second = await worker(config, "1");
		const run = first.run("预算工作台", { project: "cross" });
		void (async () => {
			for await (const event of run.events) void event;
		})();
		await expect
			.poll(() => first.pendingQuestion(run.id)?.formId)
			.toBeDefined();
		const formId = first.pendingQuestion(run.id)?.formId;
		if (formId === undefined) throw new Error("没有待确认表单");

		expect(second.answer(run.id, { decision: "确认" }, formId)).toBe(true);
		await expect
			.poll(() => second.status(run.id), { timeout: 5000 })
			.toBe("done");
		await run.result;
		const events = second.eventsSince(run.id, -1, 10_000);
		expect(
			events.filter((stored) => stored.event.type === "question:answered"),
		).toHaveLength(1);
		// A retry from the same worker must not append a second transcript entry.
		expect(second.answer(run.id, { decision: "确认" }, formId)).toBe(false);
	});

	it("resumes a run parked on another worker's slot", async () => {
		const config = await configFor();
		const owner = await worker(config, "0");
		const run = owner.run("预算工作台", { project: "parked" });
		const parked = run.result.catch((error: unknown) => error);
		void (async () => {
			for await (const event of run.events) void event;
		})();
		await expect.poll(() => owner.status(run.id)).toBe("paused");
		await owner.close();
		await parked;

		// The same slot boots again and recovers the journal; a different slot takes the POST.
		const recovered = await worker(config, "0");
		const edge = await worker(config, "1");
		expect(recovered.status(run.id)).toBe("paused");
		expect(edge.answer(run.id, { decision: "确认" })).toBe(true);
		await expect
			.poll(() => edge.status(run.id), { timeout: 5000 })
			.toBe("done");
		const events = edge.eventsSince(run.id, -1, 10_000);
		expect(
			events.filter((stored) => stored.event.type === "question:answered"),
		).toHaveLength(1);
	});
});
