import { afterEach, describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	type ElementFeedback,
	taskOptionsSchema,
} from "../src/core/config/task-options.ts";
import { collectAnchors } from "../src/core/design/ui-map.ts";
import {
	isPreviewFeedbackMessage,
	withFeedbackBridge,
} from "../src/core/infra/preview-feedback.ts";
import { openDatabase } from "../src/core/run/database.ts";
import { createEventBus } from "../src/core/run/event-bus.ts";
import { SqliteRunStore } from "../src/core/run/sqlite-run-store.ts";
import { createArtifactService } from "../src/services/artifact-service.ts";
import { prepareElementFeedback } from "../src/services/element-feedback.ts";
import { deliverRun } from "../src/services/run-delivery.ts";
import { initialPageState } from "../src/workflows/page/state.ts";

const roots: string[] = [];
const stores: SqliteRunStore[] = [];
afterEach(async () => {
	for (const store of stores.splice(0)) store.close();
	for (const root of roots.splice(0))
		await rm(root, { recursive: true, force: true });
});
async function fixture(html = '<section data-ui-id="hero">Original</section>') {
	const rootDir = await mkdtemp(join(tmpdir(), "rendering-feedback-"));
	roots.push(rootDir);
	const workspaceRoot = join(rootDir, "projects");
	const workspace = join(workspaceRoot, "demo");
	await mkdir(workspace, { recursive: true });
	const store = new SqliteRunStore(openDatabase(":memory:"));
	stores.push(store);
	store.create({
		id: "source",
		project: "demo",
		workflow: "page",
		input: "原始设计",
		startedAt: 1,
	});
	await deliverRun({
		id: "source",
		workspace,
		artifactsDir: join(workspace, "artifacts"),
		snapshotDir: join(rootDir, ".rendering/runs/source"),
		store,
		bus: createEventBus(),
		summary: { pass: 1, warn: 0, fail: 0 },
		result: {
			state: {
				...initialPageState(),
				artifacts: [{ name: "page.html", kind: "html", contents: html }],
			},
			ms: 1,
			trace: [],
			rules: { values: {}, provenance: {}, forbidden: [] },
		},
	});
	const feedback: ElementFeedback = {
		sourceRunId: "source",
		scope: "run",
		file: "page.html",
		uiId: "hero",
		comment: "标题区域压低 24px",
	};
	return { rootDir, workspaceRoot, workspace, store, feedback };
}
describe("element feedback boundaries", () => {
	it("references only the validated snapshot of the named run and gives experts a read-only reference without stuffing DOM into the prompt", async () => {
		const input = await fixture();
		const context = await prepareElementFeedback({
			...input,
			config: input,
			feedback: [input.feedback],
			project: "demo",
			runId: "next",
		});
		expect(context).toContain('"uiId": "hero"');
		expect(context).toContain('"sourceRunId": "source"');
		expect(context).not.toContain("<section");
		const reference = join(input.workspace, ".feedback/next/source/page.html");
		expect(await readFile(reference, "utf8")).toContain("Original");
		expect((await stat(reference)).mode & 0o222).toBe(0);
		const artifacts = createArtifactService(input, input.store);
		expect(
			(await artifacts.readRun("source", "page.html")).toString(),
		).not.toContain("rendering-feedback-v1");
		expect(
			(await artifacts.previewResource("source", "page.html")).data.toString(),
		).toContain("rendering-feedback-v1");
	});
	it("accepts a runtime instance suffix for a repeated generated anchor", async () => {
		const input = await fixture('<section data-ui-id="card"></section>');
		const context = await prepareElementFeedback({
			...input,
			config: input,
			project: "demo",
			runId: "next",
			feedback: [{ ...input.feedback, uiId: "card-2" }],
		});
		expect(context).toContain('"uiId": "card-2"');
	});

	it("rejects other projects, duplicate ids, stale regions and non-HTML files", async () => {
		const input = await fixture(
			'<section data-ui-id="hero"></section><div data-ui-id="hero"></div>',
		);
		const prepare = (project: string, feedback: ElementFeedback) =>
			prepareElementFeedback({
				...input,
				config: input,
				feedback: [feedback],
				project,
				runId: "next",
			});
		await expect(prepare("other", input.feedback)).rejects.toThrow(
			"不属于当前项目",
		);
		await expect(prepare("demo", input.feedback)).rejects.toThrow(
			"无法唯一定位",
		);
		await expect(
			prepare("demo", { ...input.feedback, uiId: "missing" }),
		).rejects.toThrow("无法唯一定位");
		await expect(
			prepare("demo", { ...input.feedback, file: "../page.html" }),
		).rejects.toThrow("HTML 文件");
	});
	it("targets any element by structural path, not only tagged blocks", async () => {
		const input = await fixture(
			'<section data-ui-id="hero"><h1>原始标题</h1></section>',
		);
		const context = await prepareElementFeedback({
			...input,
			config: input,
			project: "demo",
			runId: "next",
			feedback: [
				{
					sourceRunId: "source",
					scope: "run",
					file: "page.html",
					region: "hero",
					tag: "h1",
					path: "body > section:nth-of-type(1) > h1",
					text: "原始标题",
					comment: "标题再大一点",
				},
			],
		});
		expect(context).toContain('"path": "body > section:nth-of-type(1) > h1"');
		expect(context).toContain('"tag": "h1"');
		expect(context).toContain('"region": "hero"');
		expect(context).toContain("按地址找到该元素");
	});
	it("rejects an element address the delivered markup cannot satisfy", async () => {
		const input = await fixture(
			'<section data-ui-id="hero"><h1>原始标题</h1></section>',
		);
		const prepare = (target: Partial<ElementFeedback>) =>
			prepareElementFeedback({
				...input,
				config: input,
				project: "demo",
				runId: "next",
				feedback: [
					{
						sourceRunId: "source",
						scope: "run",
						file: "page.html",
						uiId: "hero",
						tag: "h1",
						path: "body > section:nth-of-type(1) > h1",
						comment: "标题再大一点",
						...target,
					},
				],
			});
		await expect(prepare({ tag: "h2", path: "body > h2" })).rejects.toThrow(
			"页面里没有 <h2>",
		);
		await expect(
			prepare({ tag: "h1", path: "body > section:nth-of-type(1) > h2" }),
		).rejects.toThrow("元素路径与标签不一致");
		// The enclosing block is verified as well, so a stale region cannot steer the rework pass.
		await expect(
			prepare({ uiId: undefined, region: "footer" }),
		).rejects.toThrow("无法唯一定位区块：footer");
	});
	it("bounded counts and comments; DOM coordinate messages cannot cross channels or inject illegal shapes", () => {
		const feedback = {
			sourceRunId: "source",
			scope: "run",
			file: "page.html",
			uiId: "hero",
			comment: "修改标题",
		};
		expect(
			taskOptionsSchema.safeParse({ feedback: Array(11).fill(feedback) })
				.success,
		).toBe(false);
		expect(
			taskOptionsSchema.safeParse({ feedback: [{ ...feedback, comment: " " }] })
				.success,
		).toBe(false);
		const message = {
			protocol: "rendering-feedback-v1",
			channel: "ours",
			type: "select",
			tag: "h1",
			path: "body > section:nth-of-type(1) > h1",
			text: "每一次出发",
			region: "hero",
			rect: { x: -4, y: 10, width: 1440, height: 300 },
		};
		expect(isPreviewFeedbackMessage(message, "ours")).toBe(true);
		expect(isPreviewFeedbackMessage(message, "different")).toBe(false);
		expect(isPreviewFeedbackMessage({ ...message, tag: "H1" }, "ours")).toBe(
			false,
		);
		expect(
			isPreviewFeedbackMessage(
				{ ...message, path: "body > h1:first-child" },
				"ours",
			),
		).toBe(false);
		expect(
			isPreviewFeedbackMessage({ ...message, text: "x".repeat(121) }, "ours"),
		).toBe(false);
		expect(isPreviewFeedbackMessage({ ...message, uiId: "" }, "ours")).toBe(
			false,
		);
		expect(
			isPreviewFeedbackMessage(
				{ ...message, rect: { ...message.rect, x: Number.NaN } },
				"ours",
			),
		).toBe(false);
		expect(
			isPreviewFeedbackMessage(
				{ ...message, rect: { ...message.rect, width: -1 } },
				"ours",
			),
		).toBe(false);
		expect(
			taskOptionsSchema.safeParse({
				feedback: [
					{
						sourceRunId: "source",
						scope: "run",
						file: "page.html",
						tag: "h1",
						path: "main > h1",
						comment: "标题再大一点",
					},
				],
			}).success,
		).toBe(true);
		expect(
			taskOptionsSchema.safeParse({
				feedback: [
					{
						sourceRunId: "source",
						scope: "run",
						file: "page.html",
						comment: "没有位置",
					},
				],
			}).success,
		).toBe(false);
		expect(withFeedbackBridge("<body>原内容</body>")).toContain(
			"原内容<script>",
		);
		expect(
			collectAnchors("<section data-ui-id='hero'></section>")[0],
		).toMatchObject({ id: "hero", count: 1 });
	});
});
