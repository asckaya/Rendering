import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { RenderingConfig } from "../src/core/config/spec.ts";
import { openDatabase } from "../src/core/run/database.ts";
import { SqliteRunStore } from "../src/core/run/sqlite-run-store.ts";
import { createRendering } from "../src/services/rendering-service.ts";
import { TEST_EXPERTS } from "./fixtures/experts.ts";

/**
 * Two workers on one database: the second gets a different worker id, so it never reclaims the
 * first worker's lease. Answers must cross the process boundary as events, because the pending
 * question lives in the owning worker's memory.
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
		await expect.poll(() => second.status(run.id)).toBe("done");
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
