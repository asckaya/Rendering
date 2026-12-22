import { afterEach, describe, expect, it } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RenderingConfig } from "../src/core/config/spec.ts";
import { openDatabase } from "../src/core/run/database.ts";
import { openProject, writeProjectManifest } from "../src/core/run/project.ts";
import { SqliteRunStore } from "../src/core/run/sqlite-run-store.ts";
import { statePaths } from "../src/core/run/state-paths.ts";
import { serve } from "../src/modes/http/index.ts";
import { createRendering } from "../src/services/rendering-service.ts";

const roots: string[] = [];
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
	for (const close of cleanups.splice(0)) await close();
	for (const root of roots.splice(0))
		await rm(root, { recursive: true, force: true });
});

async function configuration(): Promise<RenderingConfig> {
	const root = await mkdtemp(join(tmpdir(), "rendering-projects-"));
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

function finishedRun(
	store: SqliteRunStore,
	input: { id: string; project: string; userId?: string; startedAt?: number },
) {
	store.create({
		id: input.id,
		project: input.project,
		...(input.userId === undefined ? {} : { userId: input.userId }),
		workflow: "page",
		input: input.id,
		startedAt: input.startedAt ?? 1_000,
	});
	store.finish(input.id, {
		endedAt: 2_000,
		durationMs: 1_000,
		summary: { pass: 1, warn: 0, fail: 0 },
	});
}

function memory(
	store: SqliteRunStore,
	id: string,
	root: string,
	input: string,
) {
	store.appendEvent(id, {
		type: "run:memory",
		task: {},
		turns: [{ id: root, input, answers: [] }],
	});
}

describe("project management", () => {
	it("renames the directory, runs and manifest while pinning keeps the slug", async () => {
		const { app, store, config } = await application();
		const project = await openProject(
			join(config.workspaceRoot, "users", "default"),
			"alpha",
		);
		await writeProjectManifest(project.dir, {
			slug: "alpha",
			name: "Alpha",
			pinned: false,
		});
		finishedRun(store, { id: "run-alpha", project: "alpha" });

		const renamed = await app.updateProject("alpha", { name: "Beta" });
		expect(renamed).toMatchObject({ slug: "beta", name: "Beta", runs: 1 });
		expect(existsSync(project.dir)).toBe(false);
		expect(existsSync(join(project.dir, "..", "beta", "project.json"))).toBe(
			true,
		);
		expect(store.get("run-alpha")?.project).toBe("beta");

		const pinned = await app.updateProject("beta", { pinned: true });
		expect(pinned).toMatchObject({ slug: "beta", name: "Beta", pinned: true });
		expect((await app.projects())[0]).toMatchObject({
			slug: "beta",
			pinned: true,
		});
	});

	it("does not rename the default project just because it is pinned", async () => {
		const { app, config } = await application();
		const project = await openProject(
			join(config.workspaceRoot, "users", "default"),
			"default",
		);
		await writeProjectManifest(project.dir, {
			slug: "default",
			name: "默认项目",
			pinned: false,
		});
		expect(await app.updateProject("default", { pinned: true })).toMatchObject({
			slug: "default",
			pinned: true,
		});
	});

	it("deletes one user's project without touching another user's runs", async () => {
		const { app, store, config } = await application();
		const dir = join(config.workspaceRoot, "users", "default", "shared");
		await mkdir(dir, { recursive: true });
		finishedRun(store, { id: "mine", project: "shared" });
		finishedRun(store, {
			id: "theirs",
			project: "shared",
			userId: "other",
			startedAt: 3_000,
		});
		await mkdir(statePaths(config.rootDir).run("mine"), { recursive: true });
		await mkdir(join(dir, ".runs", "mine"), { recursive: true });

		expect(await app.deleteProject("shared")).toEqual({ runs: 1 });
		expect(store.get("mine")).toBeUndefined();
		expect(store.get("theirs")?.project).toBe("shared");
		expect(existsSync(dir)).toBe(false);
		expect(existsSync(statePaths(config.rootDir).run("mine"))).toBe(false);
	});

	it("rejects project slugs that could escape the user root", async () => {
		const { app } = await application();
		await expect(app.deleteProject("../../other")).rejects.toThrow(
			"项目不存在",
		);
		await expect(app.updateProject("..", { pinned: true })).rejects.toThrow(
			"项目不存在",
		);
	});

	it("deletes an empty project without touching another project", async () => {
		const { app, config } = await application();
		const empty = await app.createProject("空项目", "default");
		const other = await app.createProject("保留", "default");
		const userRoot = join(config.workspaceRoot, "users", "default");

		expect(await app.deleteProject(empty.slug, "default")).toEqual({ runs: 0 });
		expect(existsSync(join(userRoot, empty.slug))).toBe(false);
		expect(existsSync(join(userRoot, other.slug))).toBe(true);
	});
});

describe("conversation management", () => {
	it("renames and pins the thread through any of its runs, then deletes them all", async () => {
		const { app, store, config } = await application();
		const project = await openProject(
			join(config.workspaceRoot, "users", "default"),
			"alpha",
		);
		finishedRun(store, { id: "root", project: "alpha" });
		finishedRun(store, { id: "follow-up", project: "alpha", startedAt: 3_000 });
		finishedRun(store, { id: "other", project: "alpha", startedAt: 5_000 });
		memory(store, "root", "root", "第一轮");
		memory(store, "follow-up", "root", "第一轮");
		for (const id of ["root", "follow-up", "other"]) {
			await mkdir(statePaths(config.rootDir).run(id), { recursive: true });
			await mkdir(join(project.dir, ".runs", id), { recursive: true });
		}

		await writeFile(
			join(project.dir, "conversation-head.json"),
			JSON.stringify({ runId: "follow-up" }),
		);
		await mkdir(join(project.dir, "artifacts"), { recursive: true });
		await writeFile(
			join(project.dir, "delivery.json"),
			JSON.stringify({ runId: "follow-up" }),
		);
		await writeFile(
			join(project.dir, "artifacts", "index.html"),
			"<p>交付</p>",
		);

		const updated = await app.updateThread("follow-up", {
			title: "新的标题",
			pinned: true,
		});
		expect(updated).toEqual({ id: "root", title: "新的标题", pinned: true });
		const history = app.history(10).find((run) => run.id === "follow-up");
		expect(history).toMatchObject({
			threadId: "root",
			threadTitle: "新的标题",
			threadPinned: true,
		});

		expect(await app.deleteThread("root")).toEqual({ runs: 2 });
		expect(store.get("root")).toBeUndefined();
		expect(store.get("follow-up")).toBeUndefined();
		expect(store.get("other")?.id).toBe("other");
		expect(existsSync(statePaths(config.rootDir).run("root"))).toBe(false);
		expect(existsSync(join(project.dir, ".runs", "follow-up"))).toBe(false);
		expect(existsSync(join(project.dir, ".runs", "other"))).toBe(true);
		expect(existsSync(join(project.dir, "conversation-head.json"))).toBe(false);
		expect(existsSync(join(project.dir, "delivery.json"))).toBe(false);
		expect(existsSync(join(project.dir, "artifacts"))).toBe(false);
	});

	it("falls back to the run id when an old conversation has no memory event", async () => {
		const { app, store } = await application();
		finishedRun(store, { id: "legacy", project: "alpha" });
		expect(app.history(10)[0]).toMatchObject({
			id: "legacy",
			threadId: "legacy",
		});
		expect(await app.updateThread("legacy", { title: "旧会话" })).toMatchObject(
			{ id: "legacy", title: "旧会话" },
		);
	});
});

describe("project and thread HTTP routes", () => {
	it("creates, renames, lists and deletes projects and threads through the API", async () => {
		const config = await configuration();
		const server = await serve({ config, port: 0 });
		cleanups.push(() => server.close());
		const database = openDatabase(config.databasePath);
		const user = (
			database.prepare("SELECT id FROM users WHERE name = 'default'").get() as {
				id: string;
			}
		).id;
		const seed = new SqliteRunStore(database);
		finishedRun(seed, { id: "thread-root", project: "draft", userId: user });
		memory(seed, "thread-root", "thread-root", "第一轮");
		seed.close();
		const request = (path: string, init?: RequestInit) =>
			fetch(`${server.url}${path}`, {
				...init,
				headers: {
					Authorization: `Bearer ${server.token}`,
					"Content-Type": "application/json",
					...init?.headers,
				},
			});

		const created = await request("/projects", {
			method: "POST",
			body: JSON.stringify({ name: "品牌网站" }),
		});
		expect(created.status).toBe(201);
		expect(await created.json()).toMatchObject({ slug: "品牌网站", runs: 0 });

		const renamed = await request(
			`/projects/${encodeURIComponent("品牌网站")}`,
			{ method: "PATCH", body: JSON.stringify({ name: "官网" }) },
		);
		expect(renamed.status).toBe(200);
		expect(await renamed.json()).toMatchObject({ slug: "官网", name: "官网" });

		const listed = await request("/projects");
		expect(
			((await listed.json()) as { projects: { slug: string }[] }).projects.map(
				(project) => project.slug,
			),
		).toEqual(["官网", "draft"]);

		const thread = await request("/threads/thread-root", {
			method: "PATCH",
			body: JSON.stringify({ title: "改过的标题", pinned: true }),
		});
		expect(thread.status).toBe(200);
		expect(await thread.json()).toEqual({
			id: "thread-root",
			title: "改过的标题",
			pinned: true,
		});
		const runs = await request("/runs?limit=10");
		expect(
			((await runs.json()) as { runs: { threadTitle?: string }[] }).runs[0],
		).toMatchObject({ threadTitle: "改过的标题", threadPinned: true });

		expect(
			(await request("/threads/thread-root", { method: "DELETE" })).status,
		).toBe(200);
		expect(
			((await (await request("/runs?limit=10")).json()) as { runs: unknown[] })
				.runs,
		).toEqual([]);

		expect(
			(
				await request(`/projects/${encodeURIComponent("官网")}`, {
					method: "DELETE",
				})
			).status,
		).toBe(200);
		expect(
			((await (await request("/projects")).json()) as { projects: unknown[] })
				.projects,
		).toEqual([]);
	});
});
