import { afterEach, expect, it, vi } from "bun:test";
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
import {
	AgentSession,
	type ExtensionToolContext,
} from "@earendil-works/pi-coding-agent";
import { collect } from "../src/core/agents/agent-runtime.ts";
import { importAssetTool } from "../src/core/agents/import-asset.ts";
import { createPiRuntime } from "../src/core/agents/pi-adapter.ts";
import { createSessionFactory } from "../src/core/agents/pi-session.ts";
import { installedPackageContext } from "../src/core/design/installed-packages.ts";

const directories: string[] = [];
afterEach(async () => {
	vi.restoreAllMocks();
	for (const dir of directories.splice(0))
		await rm(dir, { recursive: true, force: true });
});

async function fixture() {
	const root = await mkdtemp(join(tmpdir(), "rendering-page-tools-"));
	directories.push(root);
	const cwd = join(root, "task");
	const assets = join(root, "references");
	await mkdir(join(cwd, "dist"), { recursive: true });
	await mkdir(assets);
	return { root, cwd, assets };
}

it("exposes ask in a read-only session with no file, browser or command grants", async () => {
	const { root, cwd } = await fixture();
	const { session, close } = await createSessionFactory({
		agentDir: join(root, "agent"),
	})({
		role: "router",
		cwd,
		tools: [],
		writePaths: [],
		readOnly: true,
		prompt: "test",
		ask: async (form) => ({ goal: `${form.title}预订` }),
	});
	try {
		expect(session.getActiveToolNames()).toEqual(["ask"]);
		expect(session.getCallableToolNames()).toEqual(["ask"]);
		const tool = session.agent.state.tools.find((t) => t.name === "ask");
		if (!tool) throw new Error("missing ask");
		const result = await tool.execute("ask-1", {
			id: "scope",
			title: "目标",
			questions: [{ id: "goal", label: "主操作" }],
		});
		expect(result.content[0]).toMatchObject({
			text: expect.stringContaining("主操作 → 目标预订"),
		});
	} finally {
		await close();
	}
});

it("the installed SDK exposes only the host's grants after binding extensions", async () => {
	const { root, cwd, assets } = await fixture();
	const agentDir = join(root, "agent");
	await mkdir(agentDir);
	await writeFile(join(agentDir, "SYSTEM.md"), "UNRELATED_PARENT_CONTRACT");
	await writeFile(
		join(agentDir, "APPEND_SYSTEM.md"),
		"UNRELATED_PARENT_CONTRACT",
	);
	await writeFile(join(assets, "SKILL.md"), "SKILL_BODY_ON_DISK");
	await writeFile(join(cwd, "dist/index.html"), "<h1>WORKSPACE_RESULT</h1>");
	await writeFile(join(root, "AGENTS.md"), "UNRELATED_PARENT_CONTRACT");
	const runtime = createPiRuntime({ cwd, agentDir, tools: ["bash"] });
	const observed: string[][] = [];
	vi.spyOn(AgentSession.prototype, "prompt").mockImplementation(async function (
		this: AgentSession,
	) {
		const names = this.getActiveToolNames().sort();
		observed.push(names);
		expect(this.getCallableToolNames().sort()).toEqual(names);
		expect(this.getToolDefinition("bash")).toBeUndefined();
		expect(this.systemPrompt).not.toContain("UNRELATED_PARENT_CONTRACT");
		expect(this.systemPrompt).toContain("THIS_ROLE_ONLY");
		expect(this.systemPrompt).not.toContain(
			"Help users inspect files, run commands",
		);
		expect(this.systemPrompt).not.toContain("SKILL_BODY_ON_DISK");
		if (names.includes("read")) {
			expect(this.systemPrompt).toContain("SKILL_DESCRIPTION");
			expect(this.systemPrompt).toContain(join(assets, "SKILL.md"));
			const read = this.agent.state.tools.find((tool) => tool.name === "read");
			const grep = this.agent.state.tools.find((tool) => tool.name === "grep");
			if (!read || !grep) throw new Error("missing SDK tools");
			const source = await read.execute("skill-read", {
				path: join(assets, "SKILL.md"),
			});
			expect(source.content[0]).toMatchObject({ text: "SKILL_BODY_ON_DISK" });
			const results = await grep.execute("search", {
				pattern: "WORKSPACE_RESULT",
				path: "dist",
			});
			expect(results.content[0]).toMatchObject({
				text: expect.stringContaining("index.html"),
			});
			expect(
				await this.extensionRunner.emitToolCall({
					type: "tool_call",
					toolCallId: "outside",
					toolName: "grep",
					input: { path: assets, pattern: "SKILL" },
				}),
			).toMatchObject({ block: true });
		}
		if (names.includes("write")) {
			const check = (path: string) =>
				this.extensionRunner.emitToolCall({
					type: "tool_call",
					toolName: "write",
					toolCallId: "fixture-write",
					input: { path, content: "hello" },
				});
			expect(await check("dist/index.html")).toBeUndefined();
			expect(await check("package.json")).toMatchObject({ block: true });
			expect(await check("../outside")).toMatchObject({ block: true });
		}
	});
	const reads = ["read", "grep", "ls"];
	const writes = [...reads, "write", "edit", "import_asset"];
	for (const tools of [[], reads, writes]) {
		await collect(
			runtime.run({
				role: "expert",
				prompt: "fixture",
				systemPrompt: "THIS_ROLE_ONLY",
				skills: [
					{ name: "selected", dir: assets, description: "SKILL_DESCRIPTION" },
				],
				tools,
				readRoots: [assets],
				writePaths: ["dist/index.html"],
			}),
		);
	}
	expect(observed).toEqual([[], reads.sort(), writes.sort()]);
});

it("copies original bytes and embeds assets only between granted references and outputs", async () => {
	const { root, cwd, assets } = await fixture();
	const tool = importAssetTool(cwd, {
		readRoots: [assets],
		writePaths: ["dist/index.html", "dist/assets/"],
	});
	const invoke = (source: string, path: string, marker?: string) =>
		tool.execute(
			"import",
			{ source, path, marker },
			undefined,
			undefined,
			{} as ExtensionToolContext,
		);
	const source = join(assets, "brand.png");
	const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
	const file = "dist/index.html";
	const page = join(cwd, file);
	await writeFile(source, png);
	await writeFile(join(assets, "ui.js"), 'const group = "$&";');
	await writeFile(page, '<img src="LOGO"><script>BEHAVIOR</script>');
	await invoke(source, "dist/assets/logo.png");
	expect(await readFile(join(cwd, "dist/assets/logo.png"))).toEqual(png);
	await Promise.all([
		invoke(source, file, "LOGO"),
		invoke(join(assets, "ui.js"), file, "BEHAVIOR"),
	]);
	const expected = `<img src="data:image/png;base64,${png.toString("base64")}"><script>const group = "$&";</script>`;
	expect(await readFile(page, "utf8")).toBe(expected);
	await writeFile(join(root, "outside.png"), "outside");
	await symlink(join(root, "outside.png"), join(assets, "alias.png"));
	await expect(
		invoke(join(assets, "alias.png"), "dist/assets/copy.png"),
	).rejects.toThrow("授权");
	await expect(invoke(source, "../outside.png")).rejects.toThrow("任务目录");
	await expect(invoke(source, "vite.config.js", "LOGO")).rejects.toThrow(
		"写权限",
	);
	await expect(invoke(source, file, "MISSING")).rejects.toThrow("恰好");
	await expect(invoke(source, file, "script")).rejects.toThrow("恰好");
	expect(await readFile(page, "utf8")).toBe(expected);
});

it("reads installed dependency sources through pnpm links without granting writes or an external store", async () => {
	const { root, cwd, assets } = await fixture();
	const pkg = join(cwd, "node_modules/.pnpm/widget@1.2.3/node_modules/widget");
	await mkdir(pkg, { recursive: true });
	await writeFile(
		join(cwd, "package.json"),
		JSON.stringify({ dependencies: { widget: "^1.0.0" } }),
	);
	await writeFile(
		join(pkg, "package.json"),
		JSON.stringify({ version: "1.2.3", types: "index.d.ts" }),
	);
	await writeFile(
		join(pkg, "index.d.ts"),
		"export type ButtonProps = { disabled: boolean };",
	);
	await symlink(pkg, join(cwd, "node_modules/widget"));
	await symlink(assets, join(cwd, "node_modules/outside"));
	expect(await installedPackageContext(cwd)).toContain("widget@1.2.3");
	const { session, close } = await createSessionFactory({
		agentDir: join(root, "agent"),
	})({
		role: "implement",
		cwd,
		tools: ["read", "grep", "ls", "edit"],
		writePaths: ["src/"],
		prompt: "test",
	});
	try {
		const path = "node_modules/widget";
		const guard = (toolName: string, path: string) =>
			session.extensionRunner.emitToolCall({
				type: "tool_call",
				toolName,
				toolCallId: "check",
				input: { path },
			});
		for (const name of ["ls", "grep", "read"]) {
			const tool = session.agent.state.tools.find((t) => t.name === name);
			if (!tool) throw new Error(name);
			const file = name === "read" ? `${path}/index.d.ts` : path;
			expect(await guard(name, file)).toBeUndefined();
			expect(await guard(name, "node_modules/outside")).toMatchObject({
				block: true,
			});
			const result = await tool.execute(name, {
				path: file,
				...(name === "grep" ? { pattern: "ButtonProps" } : {}),
			});
			expect(result.content[0]).toMatchObject({
				text: expect.stringContaining(
					name === "ls" ? "index.d.ts" : "ButtonProps",
				),
			});
		}
		expect(await guard("edit", `${path}/index.d.ts`)).toMatchObject({
			block: true,
		});
	} finally {
		await close();
	}
});
