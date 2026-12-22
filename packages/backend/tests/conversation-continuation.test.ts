import { afterEach, beforeEach, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../src/config.ts";
import { openDatabase } from "../src/core/run/database.ts";
import { SqliteRunStore } from "../src/core/run/sqlite-run-store.ts";
import { runWorkflow } from "../src/core/run/workflow.ts";
import { createArtifactService } from "../src/services/artifact-service.ts";
import {
	prepareConversation,
	saveMemory,
} from "../src/services/conversation-memory.ts";
import { pagePlugin } from "../src/workflows/page/plugin.ts";
import { TEST_EXPERTS } from "./fixtures/experts.ts";

let root: string;
let store: SqliteRunStore;
beforeEach(async () => {
	root = await mkdtemp(join(tmpdir(), "continue-source-"));
	store = new SqliteRunStore(openDatabase(":memory:"));
});
afterEach(async () => {
	store.close();
	await rm(root, { recursive: true, force: true });
});
async function snapshot(id: string, text: string) {
	store.create({
		id,
		project: "demo",
		workflow: "page",
		input: text,
		status: "done",
		startedAt: Date.now(),
	});
	const directory = join(root, ".rendering/runs", id);
	const files = [
		{
			name: "page.html",
			kind: "html",
			contents: `<html><body>${text}</body></html>`,
		},
		{
			name: "app/index.html",
			kind: "html",
			contents: `<html><body>${text}<button>原按钮</button></body></html>`,
		},
		{
			name: "app/assets/style.css",
			kind: "asset",
			contents: ".original {color: red}",
		},
		{
			name: "source/src/main.ts",
			kind: "asset",
			contents: "export const original = true;",
		},
	];
	for (const file of files) {
		const path = join(directory, "artifacts", file.name);
		await mkdir(join(path, ".."), { recursive: true });
		await writeFile(path, file.contents);
	}
	await writeFile(
		join(directory, "delivery.json"),
		JSON.stringify({
			version: 1,
			runId: id,
			resourceRoot: "app",
			files: files.map((file) => ({
				name: file.name,
				kind: file.kind,
				bytes: Buffer.byteLength(file.contents),
				sha256: createHash("sha256").update(file.contents).digest("hex"),
			})),
		}),
	);
	store.addArtifacts(
		id,
		files.map((file) => ({
			name: file.name,
			kind: file.kind,
			bytes: Buffer.byteLength(file.contents),
			path: join(directory, "artifacts", file.name),
		})),
	);
}
async function prepare(id: string, parentRunId?: string) {
	return prepareConversation({
		root,
		workspace: join(root, id),
		projectDir: join(root, "project"),
		id,
		project: "demo",
		text: "只改按钮文字",
		task: parentRunId
			? { parentRunId, conversation: "continue" }
			: { conversation: "new" },
		store,
		artifacts: createArtifactService(
			{ rootDir: root, workspaceRoot: root },
			store,
		),
	});
}
it("restores the delivered ancestor through cancelled turns whose old memory lacks a source pointer", async () => {
	await snapshot("original", "保留原有模块");
	await snapshot("unrelated-branch", "另一条会话不能使用");
	store.create({
		id: "cancelled",
		project: "demo",
		workflow: "page",
		input: "调整背景",
		status: "cancelled",
		startedAt: Date.now(),
	});
	await saveMemory(root, {
		version: 1,
		project: "demo",
		runId: "cancelled",
		parentRunId: "original",
		task: {},
		turns: [
			{ runId: "original", input: "保留原有模块", answers: ["保留筛选"] },
			{ runId: "cancelled", input: "调整背景", answers: [] },
		],
	});
	const next = await prepare("next", "cancelled");
	expect(next.memory.sourceRunId).toBe("original");
	expect(next.memory.turns).toHaveLength(3);
	expect(next.input).toContain("保留筛选");
	expect(
		await readFile(join(root, "next/dist/assets/style.css"), "utf8"),
	).toContain(".original");
	expect(await readFile(join(root, "next/src/main.ts"), "utf8")).toContain(
		"original = true",
	);
	expect(await readFile(join(root, "next/page.html"), "utf8")).toContain(
		"保留原有模块",
	);
	await writeFile(join(root, "next/page.html"), "patched");
	expect(
		await readFile(
			join(root, ".rendering/runs/original/artifacts/page.html"),
			"utf8",
		),
	).toContain("保留原有模块");
});
it("uses a completed parent's own snapshot even if its memory still points at an older page", async () => {
	await snapshot("first", "第一版");
	await snapshot("second", "第二版");
	await saveMemory(root, {
		version: 1,
		project: "demo",
		runId: "second",
		sourceRunId: "first",
		task: {},
		turns: [
			{ runId: "first", input: "first", answers: [] },
			{ runId: "second", input: "second", answers: [] },
		],
	});
	const next = await prepare("next", "second");
	expect(next.memory.sourceRunId).toBe("second");
	expect(await readFile(join(root, "next/page.html"), "utf8")).toContain(
		"第二版",
	);
	const fresh = await prepare("fresh");
	expect(fresh.memory.sourceRunId).toBeUndefined();
	expect(fresh.memory.turns).toHaveLength(1);
});
it("reports a missing selected snapshot rather than silently using an older page", async () => {
	await snapshot("first", "第一版");
	await snapshot("second", "第二版");
	await rm(join(root, ".rendering/runs/second/delivery.json"));
	await expect(prepare("next", "second")).rejects.toThrow(
		"历史页面交付已不可用",
	);
});
it("patches restored code without calling design experts or replacing unrelated assets", async () => {
	await snapshot("original", "保留原有模块");
	const next = await prepare("next", "original");
	const workspace = join(root, "next");
	if (!next.memory.sourceRunId) throw new Error("missing test source");
	const config = await loadConfig({
		cwd: root,
		root,
		values: { target: "static-html", maxRepairRounds: 0 },
	});
	const workflow = pagePlugin.create({
		id: "next",
		spec: undefined,
		config,
		contracts: undefined,
		devices: [],
		resourceRoot: root,
		workspace,
		projectDir: join(root, "project"),
		artifactsDir: join(workspace, "artifacts"),
		feedback: undefined,
		answerer: undefined,
		revision: undefined,
		parentTokens: undefined,
		experts: TEST_EXPERTS.map((expert) => ({ ...expert, skills: [] })),
		skills: [],
		continuationSource: next.memory.sourceRunId,
		requestText: "只改按钮文字",
	});
	const calls: string[] = [];
	const result = await runWorkflow(
		{
			...workflow,
			steps: workflow.steps.filter((step) =>
				[
					"classify",
					"plan",
					"ux",
					"ui",
					"implement",
					"compose",
					"deliver",
				].includes(step.id),
			),
		},
		{
			workspace,
			input: next.input,
			rules: [],
			runtime: {
				id: "controlled",
				async *run(request) {
					calls.push(request.role);
					if (request.role === "router") {
						expect(request.prompt).toContain("默认 mode=modify");
						yield {
							type: "delta",
							text: JSON.stringify({
								kind: "page",
								mode: "modify",
								stages: ["implement", "review", "refine"],
								reason: "局部按钮修改",
							}),
						};
						return;
					}
					expect(request.role).toBe("page-designer");
					expect(request.prompt).toContain("使用 edit 做局部补丁");
					expect(request.prompt).not.toContain("第一件事就是用 write");
					const path = join(workspace, "dist/index.html");
					const html = await readFile(path, "utf8");
					expect(html).toContain("保留原有模块");
					await writeFile(path, html.replace("原按钮", "确认查询"));
					yield { type: "delta", text: "已修改按钮文字" };
				},
			},
		},
	);
	expect(calls).toEqual(["router", "page-designer"]);
	expect(result.state.html).toContain("确认查询");
	expect(result.state.html).toContain("保留原有模块");
	expect(
		await readFile(join(workspace, "dist/assets/style.css"), "utf8"),
	).toContain(".original");
	expect(
		await readFile(
			join(root, ".rendering/runs/original/artifacts/app/index.html"),
			"utf8",
		),
	).toContain("原按钮");
});
