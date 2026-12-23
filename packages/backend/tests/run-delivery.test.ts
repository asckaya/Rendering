import { afterEach, describe, expect, it } from "bun:test";
import { existsSync } from "node:fs";
import {
	mkdir,
	mkdtemp,
	readFile,
	rm,
	symlink,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unzipSync } from "fflate";
import { loadDesignSystem } from "../src/core/design/design-system.ts";
import { resolveTheme } from "../src/core/design/design-tokens.ts";
import { resolveTarget } from "../src/core/design/target.ts";
import { openDatabase } from "../src/core/run/database.ts";
import {
	createEventBus,
	type RenderingEvent,
} from "../src/core/run/event-bus.ts";
import { SqliteRunStore } from "../src/core/run/sqlite-run-store.ts";
import {
	defineWorkflow,
	type RunResult,
	runWorkflow,
} from "../src/core/run/workflow.ts";
import { step } from "../src/core/run/workflow-step.ts";
import { createArtifactService } from "../src/services/artifact-service.ts";
import { prepareConversation } from "../src/services/conversation-memory.ts";
import { deliverRun, resetWorkspace } from "../src/services/run-delivery.ts";
import { buildArtifacts } from "../src/workflows/page/artifacts.ts";
import { pageChecks, runPageChecks } from "../src/workflows/page/checks.ts";
import { composePage } from "../src/workflows/page/compose.ts";
import {
	initialPageState,
	type PageState,
} from "../src/workflows/page/state.ts";
import { workspaceRoot } from "../src/workspace-root.ts";
import { fakeRuntime } from "./support/fake-runtime.ts";

const roots: string[] = [];
const stores: SqliteRunStore[] = [];
afterEach(async () => {
	for (const store of stores.splice(0)) store.close();
	for (const root of roots.splice(0)) await rm(root, { recursive: true });
});
async function setup() {
	const root = await mkdtemp(join(tmpdir(), "wb-delivery-"));
	roots.push(root);
	const store = new SqliteRunStore(openDatabase(":memory:"));
	stores.push(store);
	const id = "delivery-contract";
	const workspaceRoot = join(root, "workspaces");
	const workspace = join(workspaceRoot, "users", "default", "demo");
	await mkdir(workspace, { recursive: true });
	store.create({
		id,
		project: "demo",
		workflow: "page",
		input: "设计页面",
		startedAt: Date.now(),
	});
	const bus = createEventBus();
	const result: RunResult<PageState> = {
		state: {
			...initialPageState(),
			artifacts: [
				{ name: "page.html", kind: "html", contents: "<h1>交付页面</h1>" },
				{ name: "tokens.json", kind: "json", contents: '{"brand":"#123456"}' },
				{ name: "report.md", kind: "markdown", contents: "# 检查报告" },
			],
		},
		ms: 42,
		trace: [],
		rules: { values: {}, provenance: {}, forbidden: [] },
	};
	return {
		rootDir: root,
		workspaceRoot,
		id,
		result,
		workspace,
		artifactsDir: join(workspace, "artifacts"),
		snapshotDir: join(root, ".rendering", "runs", id),
		summary: { pass: 1, warn: 0, fail: 0 },
		store,
		bus,
	};
}
describe("resetWorkspace", () => {
	it("drops one run's scratch files and keeps the project's shared record", async () => {
		const root = await mkdtemp(join(tmpdir(), "wb-reset-"));
		roots.push(root);
		const workspace = join(root, "demo");
		const artifacts = join(workspace, "artifacts");
		await mkdir(join(workspace, "design"), { recursive: true });
		await mkdir(join(workspace, "ledger"), { recursive: true });
		await mkdir(artifacts, { recursive: true });
		await writeFile(join(workspace, "design", "ux.md"), "# 拾光咖啡");
		await writeFile(join(workspace, "spec.json"), "{}");
		await writeFile(join(workspace, "page.html"), "<html></html>");
		await writeFile(join(workspace, "ledger", "tasks.json"), "[]");
		await writeFile(join(artifacts, "index.html"), "<html></html>");
		await writeFile(join(workspace, "delivery.json"), "{}");
		await writeFile(join(workspace, "project.json"), "{}");

		await resetWorkspace(workspace, artifacts);

		expect(existsSync(join(workspace, "design"))).toBe(false);
		expect(existsSync(join(workspace, "spec.json"))).toBe(false);
		expect(existsSync(join(workspace, "page.html"))).toBe(false);
		expect(existsSync(join(workspace, "ledger", "tasks.json"))).toBe(true);
		expect(existsSync(join(artifacts, "index.html"))).toBe(true);
		expect(existsSync(join(workspace, "delivery.json"))).toBe(true);
		expect(existsSync(join(workspace, "project.json"))).toBe(true);
	});
});

describe("delivery completion event", () => {
	it("checks, packages, previews and restores local code at model-selected paths without an assets directory", async () => {
		const run = await setup();
		const {
			workspace,
			result: { state },
		} = run;
		const dist = join(workspace, "dist");
		await mkdir(join(dist, "modules"), { recursive: true });
		const html =
			'<!doctype html><html><head><link rel="stylesheet" href="theme.css?v=1"></head><body><div data-component="service-notice">通知</div><script src="./modules/actions.js"></script></body></html>';
		const styles = ".cw-notice { color: #abcdef }";
		const script = "function setupNotice() {}";
		await writeFile(join(dist, "index.html"), html);
		await writeFile(join(dist, "theme.css"), styles);
		await writeFile(join(dist, "unreferenced.js"), script);
		const tokens = resolveTheme("brand-blue").tokens;
		await composePage(
			state,
			workspace,
			tokens,
			resolveTarget("static-html"),
			"dev",
		);
		const brand = await loadDesignSystem(
			join(workspaceRoot(), "config/design-systems"),
			"eastern",
		);
		const checks = pageChecks({ designer: "dev" }, false, async () => brand);
		const check = () => runPageChecks(checks, state, workspace);
		expect(await check()).toContainEqual(
			expect.objectContaining({
				check: "设计系统组件依赖",
				level: "fail",
				evidence: expect.stringContaining("setupNotice"),
			}),
		);
		await writeFile(join(dist, "modules/actions.js"), script);
		const findings = await check();
		expect(findings).toContainEqual(
			expect.objectContaining({ check: "设计系统组件依赖", level: "pass" }),
		);
		expect(findings).toContainEqual(
			expect.objectContaining({ check: "颜色来自 token", level: "warn" }),
		);
		state.artifacts = buildArtifacts(state, tokens);
		await deliverRun(run);
		const artifacts = createArtifactService(run, run.store);
		expect(
			(
				await artifacts.previewResource(run.id, "modules/actions.js")
			).data.toString(),
		).toBe(script);
		const zip = unzipSync(await artifacts.readRun(run.id, "project.zip"));
		expect(zip["app/theme.css"]).toEqual(new TextEncoder().encode(styles));
		expect(zip["app/modules/actions.js"]).toEqual(
			new TextEncoder().encode(script),
		);
		const next = join(run.rootDir, "next");
		await prepareConversation({
			root: run.rootDir,
			workspace: next,
			projectDir: workspace,
			id: "next",
			project: "demo",
			text: "修改",
			task: { parentRunId: run.id },
			store: run.store,
			artifacts,
		});
		expect(await readFile(join(next, "dist/modules/actions.js"), "utf8")).toBe(
			script,
		);
		expect(await readFile(join(next, "dist/theme.css"), "utf8")).toBe(styles);
	});
	it("keeps the preview entry declared by the workflow and falls back to the first root document", async () => {
		const declared = await setup();
		declared.result.state.artifacts = [
			{ name: "start.html", kind: "html", contents: "<h1>入口</h1>" },
			{ name: "docs/guide.html", kind: "html", contents: "<h1>指南</h1>" },
		];
		declared.result.state.previewEntry = "start.html";
		await deliverRun(declared);
		const declaredService = createArtifactService(declared, declared.store);
		expect(await declaredService.runManifest(declared.id)).toMatchObject({
			previewEntry: "start.html",
		});

		const inferred = await setup();
		inferred.result.state.artifacts = [
			{ name: "docs/guide.html", kind: "html", contents: "<h1>指南</h1>" },
			{ name: "start.html", kind: "html", contents: "<h1>入口</h1>" },
		];
		await deliverRun(inferred);
		const inferredService = createArtifactService(inferred, inferred.store);
		expect(await inferredService.runManifest(inferred.id)).toMatchObject({
			previewEntry: "start.html",
		});
	});
	it("rounds in one project stay independent, with assets and binary files inside the snapshot and package", async () => {
		const first = await setup();
		await mkdir(join(first.workspace, "dist", "assets"), { recursive: true });
		await writeFile(
			join(first.workspace, "dist", "assets", "app.js"),
			"window.test = 1",
		);
		await writeFile(
			join(first.workspace, "dist", "icon.png"),
			new Uint8Array([0, 128, 255]),
		);
		first.result.state.artifactDir = "dist";
		await deliverRun(first);
		const service = createArtifactService(first, first.store);
		const secondId = "delivery-next";
		first.store.create({
			id: secondId,
			project: "demo",
			workflow: "page",
			input: "第二轮",
			startedAt: Date.now(),
		});
		const second = {
			...first,
			id: secondId,
			snapshotDir: join(first.rootDir, ".rendering", "runs", secondId),
			result: {
				...first.result,
				state: {
					...initialPageState(),
					artifacts: [
						{
							name: "page.html",
							kind: "html" as const,
							contents: "<h1>第二轮</h1>",
						},
					],
				},
			},
		};
		await deliverRun(second);
		expect((await service.readRun(first.id, "page.html")).toString()).toContain(
			"交付页面",
		);
		expect(
			(await service.readProject("demo", "page.html")).toString(),
		).toContain("第二轮");
		expect(
			(
				await service.previewResource(first.id, "assets/app.js")
			).data.toString(),
		).toBe("window.test = 1");
		const archive = unzipSync(await service.readRun(first.id, "project.zip"));
		expect(archive["app/icon.png"]).toEqual(new Uint8Array([0, 128, 255]));
		expect(archive["page.html"]).toBeDefined();
		await expect(
			service.readRun(secondId, "app/assets/app.js"),
		).rejects.toMatchObject({
			status: 404,
		});
	});
	it("a modified or symlinked snapshot is refused, and history never silently reads project files", async () => {
		const input = await setup();
		await deliverRun(input);
		const service = createArtifactService(input, input.store);
		const path = join(input.snapshotDir, "artifacts", "page.html");
		await writeFile(path, "<h1>篡改</h1>");
		await expect(service.readRun(input.id, "page.html")).rejects.toMatchObject({
			code: "SNAPSHOT_MODIFIED",
		});
		await rm(path);
		await symlink(
			join(input.workspace, "artifacts", "page.html"),
			path,
			"file",
		);
		await expect(service.readRun(input.id, "page.html")).rejects.toMatchObject({
			code: "UNSAFE_ARTIFACT",
		});
		input.store.create({
			id: "legacy",
			project: "demo",
			workflow: "page",
			input: "旧历史",
			startedAt: Date.now(),
		});
		input.store.finish("legacy", {
			endedAt: Date.now(),
			durationMs: 1,
			summary: input.summary,
		});
		expect(await service.runManifest("legacy")).toMatchObject({
			available: false,
			artifacts: [],
			code: "SNAPSHOT_UNAVAILABLE",
		});
		await expect(service.readRun("legacy", "page.html")).rejects.toMatchObject({
			status: 409,
		});
		await expect(
			service.readRun(input.id, "../delivery.json"),
		).rejects.toMatchObject({
			status: 400,
		});
	});
	it("closing with workspace retention removes implementation files but keeps delivery, ledger and project metadata", async () => {
		const input = await setup();
		await writeFile(join(input.workspace, "index.html"), "source");
		await writeFile(join(input.workspace, "project.json"), "{}");
		await mkdir(join(input.workspace, "ledger"));
		await writeFile(join(input.workspace, "ledger", "notes.md"), "history");
		const output = await deliverRun({ ...input, keepWorkspace: false });
		expect(existsSync(join(input.workspace, "index.html"))).toBe(false);
		expect(existsSync(join(input.workspace, "project.json"))).toBe(true);
		expect(existsSync(join(input.workspace, "ledger", "notes.md"))).toBe(true);
		expect(output.files.every((path) => existsSync(path))).toBe(true);
	});
	it("emitted once after files and history commit, with files matching the delivery exactly", async () => {
		const input = await setup();
		const events: RenderingEvent[] = [];
		input.bus.subscribe((event) => {
			events.push(event);
			if (event.type === "run:done") {
				expect(event.files).toHaveLength(4);
				expect(
					event.files.every((file) =>
						existsSync(join(input.snapshotDir, "artifacts", file)),
					),
				).toBe(true);
				expect(input.store.get(input.id)?.status).toBe("done");
				expect(
					input.store.artifacts(input.id).map((artifact) => artifact.path),
				).toEqual(
					event.files
						.map((name) => join(input.snapshotDir, "artifacts", name))
						.sort(),
				);
			}
		});
		const outcome = await deliverRun(input);
		expect(events).toEqual([
			{
				type: "run:done",
				ms: 42,
				files: ["page.html", "tokens.json", "report.md", "project.zip"],
			},
		]);
		expect(outcome.files.every((path) => existsSync(path))).toBe(true);
		expect(input.store.get(input.id)?.summary).toEqual(input.summary);
	});
	it("a failed write emits no success event and never marks the run complete", async () => {
		const input = await setup();
		input.result.state.artifacts = [
			{ name: "../outside.html", kind: "html", contents: "bad" },
		];
		const events: RenderingEvent[] = [];
		input.bus.subscribe((event) => events.push(event));
		await expect(deliverRun(input)).rejects.toThrow("非法产物名");
		expect(events).toEqual([]);
		expect(input.store.get(input.id)?.status).toBe("running");
	});
	it("the executor finishing steps is not passed off as a completed file delivery", async () => {
		const bus = createEventBus();
		const events: RenderingEvent[] = [];
		bus.subscribe((event) => events.push(event));
		await runWorkflow(
			defineWorkflow({
				id: "execution",
				title: "执行",
				init: () => ({}),
				steps: [step("implement", "准备交付", async () => undefined)],
			}),
			{ input: "x", rules: [], runtime: fakeRuntime({}), bus },
		);
		expect(events.map((event) => event.type)).toEqual([
			"run:start",
			"step:start",
			"step:done",
		]);
	});
});
