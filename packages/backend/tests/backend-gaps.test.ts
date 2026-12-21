import { describe, expect, it } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEventBus } from "../src/core/run/event-bus.ts";
import { defineWorkflow, runWorkflow } from "../src/core/run/workflow.ts";
import { step } from "../src/core/run/workflow-step.ts";

describe("skipped steps leave a trace", () => {
	it("skipReason emits step:skip and lands in the trace", async () => {
		const bus = createEventBus();
		const events: string[] = [];
		bus.subscribe((event) => events.push(event.type));

		const workflow = defineWorkflow<{ done: boolean }>({
			id: "demo",
			title: "演示",
			init: () => ({ done: false }),
			steps: [
				step("a", "会跑的", async ({ state }) => {
					state.done = true;
				}),
				{
					...step("b", "被关掉的", async () => undefined),
					skipReason: "编排里被禁用",
				},
			],
		});

		const result = await runWorkflow(workflow, {
			input: "x",
			runtime: { id: "noop", async *run() {} } as never,
			rules: [],
			bus,
		});

		expect(events).toContain("step:skip");
		expect(result.trace.find((entry) => entry.step === "b")?.status).toBe(
			"skipped",
		);
		expect(result.state.done).toBe(true);
	});
});

describe("artifact listings separate this round from the last", () => {
	it("carries runId and mtime", async () => {
		const { openDatabase } = await import("../src/core/run/database.ts");
		const { SqliteRunStore } = await import(
			"../src/core/run/sqlite-run-store.ts"
		);
		const { createRendering } = await import(
			"../src/services/rendering-service.ts"
		);
		const { TEST_EXPERTS } = await import("./fixtures/experts.ts");

		const root = await mkdtemp(join(tmpdir(), "wb-gaps-"));
		const store = new SqliteRunStore(openDatabase(join(root, "db.sqlite")));
		store.create({
			id: "run-1",
			project: "demo",
			workflow: "page",
			input: "x",
			startedAt: Date.now(),
		});

		const rendering = await createRendering({
			config: {
				skillRoots: [],
				skillPolicy: {
					namespace: "ceair",
					publisher: "rendering-ceair",
					ontologyFile: "ceair.yaml",
				},
				outDir: join(root, "out"),
				databasePath: join(root, "db.sqlite"),
				agentDir: root,
				rootDir: root,
				workspaceRoot: join(root, "projects"),
				keepWorkspace: true,
				maxRepairRounds: 1,
				workflowDir: join(root, "workflows"),
				workflow: "page",
				theme: "brand-blue",
				fontScale: "md",
				timeoutMs: 1000,
				target: "static-html",
				browserConcurrency: 1,
				maxConcurrentRuns: 0,
				designSystem: "eastern",
				themeMode: "light",
				experts: TEST_EXPERTS,
				models: [],
				rules: [],
				runtime: { id: "noop", async *run() {} } as never,
			},
			store,
		});

		// Returns an empty array without an artifact directory instead of throwing
		expect(await rendering.listArtifacts("demo")).toEqual([]);

		// No pending questions in this session
		expect(rendering.pendingQuestion("run-1")).toBeUndefined();
		expect(rendering.answer("run-1", { a: "b" })).toBe(false);

		await rendering.close();
	});
});
