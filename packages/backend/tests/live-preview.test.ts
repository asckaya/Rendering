import { afterEach, describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "../src/core/run/database.ts";
import { SqliteRunStore } from "../src/core/run/sqlite-run-store.ts";
import { createArtifactService } from "../src/services/artifact-service.ts";

const roots: string[] = [];
const stores: SqliteRunStore[] = [];
afterEach(async () => {
	for (const store of stores.splice(0)) store.close();
	for (const root of roots.splice(0)) await rm(root, { recursive: true });
});

async function setup(target: "static-html" | "react-vite", id: string) {
	const root = await mkdtemp(join(tmpdir(), "wb-live-preview-"));
	roots.push(root);
	const store = new SqliteRunStore(openDatabase(":memory:"));
	stores.push(store);
	const workspaceRoot = join(root, "workspaces");
	const project = "demo";
	const workspace = join(
		workspaceRoot,
		"users",
		"default",
		project,
		".runs",
		id,
	);
	await mkdir(workspace, { recursive: true });
	const conversationDir = join(root, ".rendering", "runs", id);
	await mkdir(conversationDir, { recursive: true });
	await writeFile(
		join(conversationDir, "conversation.json"),
		JSON.stringify({
			version: 1,
			project,
			runId: id,
			task: { target },
			turns: [],
		}),
	);
	store.create({
		id,
		project,
		workflow: "solo",
		input: "生成页面",
		startedAt: Date.now(),
		status: "running",
	});
	const artifacts = createArtifactService(
		{ rootDir: root, workspaceRoot },
		store,
	);
	return { artifacts, workspace, id };
}

describe("live static HTML preview", () => {
	it("serves generated HTML and design docs while the run is still writing", async () => {
		const { artifacts, workspace, id } = await setup("static-html", "live-1");
		expect(await artifacts.runManifest(id)).toEqual({
			available: false,
			live: true,
			artifacts: [],
			code: "GENERATING",
			reason: "页面仍在生成，文件写出后会实时更新。",
		});
		await expect(artifacts.readRun(id, "page.html")).rejects.toMatchObject({
			status: 409,
			code: "GENERATING",
		});

		await mkdir(join(workspace, "design"), { recursive: true });
		await mkdir(join(workspace, "dist", "assets"), { recursive: true });
		await writeFile(join(workspace, "dist", "index.html"), "<h1>第一版</h1>");
		await writeFile(
			join(workspace, "dist", "assets", "app.css"),
			"h1{color:red}",
		);
		await writeFile(join(workspace, "design", "ui.md"), "# UI 方案");
		await writeFile(join(workspace, "brief.md"), "internal");

		const first = await artifacts.runManifest(id);
		expect(first).toMatchObject({
			available: true,
			live: true,
			previewEntry: "page.html",
		});
		expect(first.artifacts.map((file) => file.name)).toEqual([
			"page.html",
			"design/ui.md",
		]);
		expect((await artifacts.readRun(id, "page.html")).toString()).toBe(
			"<h1>第一版</h1>",
		);
		expect((await artifacts.readRun(id, "design/ui.md")).toString()).toBe(
			"# UI 方案",
		);
		expect(
			(await artifacts.previewResource(id, "page.html")).data.toString(),
		).toContain("<h1>第一版</h1>");
		expect(
			(await artifacts.previewResource(id, "assets/app.css")).data.toString(),
		).toBe("h1{color:red}");
		await expect(artifacts.readRun(id, "brief.md")).rejects.toMatchObject({
			status: 404,
			code: "ARTIFACT_NOT_FOUND",
		});
		await expect(
			artifacts.previewResource(id, "../brief.md"),
		).rejects.toMatchObject({ status: 400, code: "INVALID_ARTIFACT_PATH" });

		await writeFile(
			join(workspace, "dist", "index.html"),
			"<h1>第二版实时内容</h1>",
		);
		const second = await artifacts.runManifest(id);
		expect(second.artifacts[0]?.bytes).not.toBe(first.artifacts[0]?.bytes);
		expect((await artifacts.readRun(id, "page.html")).toString()).toContain(
			"第二版实时内容",
		);
		expect(
			(await artifacts.previewResource(id, "page.html")).data.toString(),
		).toContain("第二版实时内容");
	});

	it("keeps environment-backed targets on the old generating state", async () => {
		const { artifacts, workspace, id } = await setup("react-vite", "live-2");
		await mkdir(join(workspace, "dist"), { recursive: true });
		await writeFile(join(workspace, "dist", "index.html"), "<h1>built</h1>");
		const manifest = await artifacts.runManifest(id);
		expect(manifest).toEqual({
			available: false,
			artifacts: [],
			code: "GENERATING",
			reason: "本次交付仍在生成。",
		});
		await expect(
			artifacts.previewResource(id, "page.html"),
		).rejects.toMatchObject({ status: 409, code: "GENERATING" });
	});
});
