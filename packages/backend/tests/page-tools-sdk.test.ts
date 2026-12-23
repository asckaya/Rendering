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
import { parse, serialize } from "parse5";
import { collect } from "../src/core/agents/agent-runtime.ts";
import { importAssetTool } from "../src/core/agents/import-asset.ts";
import {
	type ModelConfig,
	materializeModels,
} from "../src/core/agents/model-registry.ts";
import { createPiRuntime } from "../src/core/agents/pi-adapter.ts";
import { createSessionFactory } from "../src/core/agents/pi-session.ts";
import {
	designSystemContext,
	loadDesignSystem,
} from "../src/core/design/design-system.ts";
import { installedPackageContext } from "../src/core/design/installed-packages.ts";
import { setCredential } from "../src/core/infra/auth-storage.ts";
import { workspaceRoot } from "../src/workspace-root.ts";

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

function invokeTool(session: AgentSession) {
	return async (name: string, input: Record<string, unknown>) => {
		const tool = session.agent.state.tools.find((item) => item.name === name);
		if (!tool) throw new Error(`missing ${name}`);
		const guard = await session.extensionRunner.emitToolCall({
			type: "tool_call",
			toolName: name,
			toolCallId: name,
			input,
		});
		if (guard?.block) throw new Error(guard.reason);
		const { content } = await tool.execute(name, input);
		return content
			.map((block) => (block.type === "text" ? block.text : ""))
			.join("\n");
	};
}

function localProvider(root: string, cwd: string, baseUrl: string) {
	const agentDir = join(root, "agent");
	const model: ModelConfig = {
		alias: "fixture",
		provider: "fixture",
		modelId: "fixture",
		api: "openai-completions",
		baseUrl,
	};
	materializeModels([model], agentDir);
	setCredential(agentDir, model.provider, "fixture");
	return { cwd, agentDir, models: [model] };
}

function completion(delta: Record<string, unknown>) {
	const frame = JSON.stringify({
		id: "fixture",
		model: "fixture",
		object: "chat.completion.chunk",
		choices: [
			{
				index: 0,
				delta,
				finish_reason: "tool_calls" in delta ? "tool_calls" : "stop",
			},
		],
	});
	return new Response(`data: ${frame}\n\ndata: [DONE]\n\n`, {
		headers: { "Content-Type": "text/event-stream" },
	});
}

it("recovers from an explicit overflow by compacting before continuing the same session", async () => {
	const { cwd, root } = await fixture();
	const requests: string[] = [];
	const server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		async fetch(request) {
			requests.push(await request.text());
			if (requests.length === 1)
				return Response.json(
					{
						error: {
							message:
								"Input length exceeds model's maximum context length (262144).",
						},
					},
					{ status: 400 },
				);
			const content = requests.length === 2 ? "private summary" : "done";
			return completion({ role: "assistant", content });
		},
	});
	try {
		const runtime = createPiRuntime(
			localProvider(root, cwd, server.url.origin),
		);
		const events = await Array.fromAsync(
			runtime.run({ role: "implement", prompt: "x".repeat(100000) }),
		);
		expect(requests).toHaveLength(3);
		expect(requests[2]?.length).toBeLessThan(requests[0]?.length ?? 0);
		expect(requests[2]).toContain("private summary");
		expect(JSON.stringify(events)).not.toContain("private summary");
		expect(events.filter((event) => event.type === "retry")).toHaveLength(0);
		expect(events.filter((event) => event.type === "compaction")).toEqual([
			{ type: "compaction", phase: "started", reason: "overflow" },
			{
				type: "compaction",
				phase: "completed",
				reason: "overflow",
				willRetry: true,
				tokensBefore: expect.any(Number),
				estimatedTokensAfter: expect.any(Number),
			},
		]);
		expect(events.at(-1)).toEqual({ type: "end", text: "done" });
	} finally {
		await server.stop(true);
	}
});

it("retries only the failed provider request after append, keeping the tool result in context exactly once", async () => {
	const { cwd, root } = await fixture();
	const path = "dist/retry.html";
	const requests: string[] = [];
	const server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		async fetch(request) {
			requests.push(await request.text());
			if (requests.length === 2)
				return Response.json(
					{ error: { message: "Service temporarily unavailable" } },
					{ status: 503 },
				);
			const first = requests.length === 1;
			const delta = first
				? {
						role: "assistant",
						tool_calls: [
							{
								index: 0,
								type: "function",
								id: "call_append",
								function: {
									name: "append",
									arguments: JSON.stringify({ path, content: "写入一次" }),
								},
							},
						],
					}
				: { role: "assistant", content: "done" };
			return completion(delta);
		},
	});
	try {
		const runtime = createPiRuntime(
			localProvider(root, cwd, server.url.origin),
		);
		const events = await Array.fromAsync(
			runtime.run({
				role: "implement",
				prompt: "test",
				tools: ["append"],
				writePaths: ["dist/"],
			}),
		);
		expect(requests).toHaveLength(3);
		expect(requests[2]?.match(/已追加/gu)).toHaveLength(1);
		expect(await readFile(join(cwd, path), "utf8")).toBe("写入一次");
		expect(events.filter((event) => event.type === "retry")).toEqual([
			{ type: "retry", retry: 1, maxRetries: 5, delayMs: 2000 },
		]);
		expect(events.at(-1)).toEqual({ type: "end", text: "done" });
	} finally {
		await server.stop(true);
	}
}, 10000);

it("does not retry a rejected credential and stops backoff immediately on cancellation", async () => {
	const { cwd, root } = await fixture();
	const controller = new AbortController();
	let requests = 0;
	const server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		fetch() {
			requests++;
			return requests === 1
				? Response.json({ error: { message: "Unauthorized" } }, { status: 401 })
				: Response.json({ error: { message: "Bad Gateway" } }, { status: 502 });
		},
	});
	try {
		const runtime = createPiRuntime(
			localProvider(root, cwd, server.url.origin),
		);
		const request = {
			role: "implement",
			prompt: "test",
			signal: controller.signal,
		};
		await expect(collect(runtime.run(request))).rejects.toThrow("模型网关");
		expect(requests).toBe(1);
		const cancel = async () => {
			for await (const event of runtime.run(request))
				if (event.type === "retry")
					controller.abort(new Error("cancel backoff"));
		};
		await expect(cancel()).rejects.toThrow("cancel backoff");
		expect(requests).toBe(2);
	} finally {
		await server.stop(true);
	}
});

it("bounds retries even when the gateway stays unavailable", async () => {
	const { cwd, root } = await fixture();
	let requests = 0;
	const server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		fetch() {
			requests++;
			return Response.json(
				{ error: { message: "Bad Gateway" } },
				{ status: 502 },
			);
		},
	});
	try {
		const open = createSessionFactory(
			localProvider(root, cwd, server.url.origin),
		);
		const { session, close } = await open({
			role: "implement",
			prompt: "test",
		});
		try {
			session.settingsManager.applyOverrides({ retry: { baseDelayMs: 1 } });
			const delays: number[] = [];
			session.subscribe((event) => {
				if (event.type === "auto_retry_start") delays.push(event.delayMs);
			});
			await session.prompt("test");
			expect(delays).toEqual([1, 2, 4, 8, 16]);
			expect(requests).toBe(6);
		} finally {
			await close();
		}
	} finally {
		await server.stop(true);
	}
});

it("browses only the design files granted to this stage, including through a text pipeline", async () => {
	const { root, cwd, assets } = await fixture();
	const dir = join(assets, "eastern");
	await mkdir(join(dir, "components"), { recursive: true });
	const demo = join(dir, "components", "demo.html");
	await writeFile(demo, "card 甲\ncard 乙\nother 丙\n");
	await writeFile(join(dir, "components", "unlisted.html"), "private card");
	await symlink(
		join(dir, "components", "unlisted.html"),
		join(dir, "components", "alias.html"),
	);
	const { session, close } = await createSessionFactory({
		agentDir: join(root, "agent"),
	})({
		role: "review",
		readOnly: true,
		prompt: "test",
		cwd,
		designRoot: dir,
		readRoots: [demo],
		tools: [
			"ls",
			"grep",
			"text",
			"read",
			"append",
			"write",
			"format_html",
			"bash",
		],
	});
	try {
		const call = invokeTool(session);
		expect(session.getCallableToolNames().sort()).toEqual([
			"grep",
			"ls",
			"read",
			"text",
		]);
		const path = "design-systems/eastern/components";
		expect(await call("ls", { path: dir })).toBe("components/");
		expect(await call("ls", { path })).toBe("demo.html");
		await expect(
			call("read", { path: `config/${path}/unlisted.html` }),
		).rejects.toThrow("读取其他资料");
		const matches = await call("grep", {
			path: dir,
			pattern: "card",
			glob: "*.html",
		});
		expect(matches).toContain("components/demo.html:1:");
		expect(matches).not.toContain("private");
		expect(await call("read", { path: `${path}/demo.html` })).toContain(
			"card 甲",
		);
		expect(
			await call("text", {
				path,
				command: "cat *.html | grep card | awk '{print $2}'",
			}),
		).toBe("甲\n乙");
		expect(
			await call("text", {
				path,
				command: `sed -n '2,3p' demo.html | awk '{print NR+1, $2}'`,
			}),
		).toBe("2 乙\n3 丙");
		expect(
			await call("text", {
				path,
				command: "cat demo.html 2>/dev/null | head -1 || ls",
			}),
		).toBe("card 甲");
		expect(
			await call("text", {
				path,
				command: "cat missing 2>/dev/null || ls && tail -1 demo.html",
			}),
		).toBe("demo.html\nother 丙");
		for (const command of [
			"cat unlisted.html",
			"cat ../private",
			"cat alias.html",
			"cat demo.html > unlisted.html",
			"cat demo.html 2>unlisted.html",
			"ls || cat demo.html > unlisted.html",
			"ls && node test",
			"ls || cat $(ls)",
			"node test",
			"cat $(ls)",
			"cat demo.html; ls",
			"sed -i 's/card/demo/g' demo.html",
			"sed -n '1w output' demo.html",
			"sed -n '1p' -e '2w output' demo.html",
			"curl https://example.org",
		]) {
			await expect(call("text", { path, command })).rejects.toThrow();
		}
		await expect(
			call("read", { path: `${path}/unlisted.html` }),
		).rejects.toThrow();
		await expect(call("ls", { path: assets })).rejects.toThrow();
		expect(
			await readFile(join(dir, "components", "unlisted.html"), "utf8"),
		).toBe("private card");
	} finally {
		await close();
	}
});

it("searches the selected real component catalog from its package root", async () => {
	const { root, cwd } = await fixture();
	const system = await loadDesignSystem(
		join(workspaceRoot(), "config/design-systems"),
		"eastern",
	);
	if (!system) throw new Error("missing brand");
	const { readRoots } = designSystemContext(system, "implement", "static-html");
	const { session, close } = await createSessionFactory({
		agentDir: join(root, "agent"),
	})({
		role: "implement",
		prompt: "test",
		cwd,
		designRoot: system.dir,
		readRoots,
		tools: ["ls", "grep", "text"],
	});
	try {
		const call = invokeTool(session);
		const path = "design-systems/eastern";
		expect(await call("ls", { path })).toContain("components/");
		expect(
			await call("grep", {
				path: `config/${path}/components/ui.js`,
				pattern: "setupNotice",
			}),
		).toContain("setupNotice");
		const listing = await call("text", {
			path: `${path}/components`,
			command: "cat components/index.json 2>/dev/null | head -c 5000 || ls",
		});
		expect(listing).toContain("index.json");
		expect(listing).toContain("ui.css");
		expect(await call("grep", { path, pattern: "setupNotice" })).toContain(
			"components/ui.js:",
		);
		expect(
			await call("text", {
				path,
				command: "cat components/ui.js | grep setupNotice | head -1",
			}),
		).toContain("setupNotice");
	} finally {
		await close();
	}
});

it("serializes long UTF-8 chunks and keeps edit batches atomic across failures and direct retries", async () => {
	const { root, cwd } = await fixture();
	const { session, close } = await createSessionFactory({
		agentDir: join(root, "agent"),
	})({
		role: "implement",
		prompt: "test",
		cwd,
		tools: ["write", "append", "edit", "format_html", "diagnose"],
		writePaths: ["dist/"],
	});
	try {
		const call = invokeTool(session);
		const path = "dist/pages/large.html";
		const chunks = [
			"<!doctype html>\n<html><body>",
			...Array.from(
				{ length: 12 },
				(_, i) => `<section id="part-${i}">${"中文".repeat(1600)}</section>\n`,
			),
			"</body></html>",
		];
		await Promise.all(
			chunks.map((content) => call("append", { path, content })),
		);
		const original = chunks.join("");
		const read = () => readFile(join(cwd, path), "utf8");
		expect(await read()).toBe(original);
		const first = { oldText: 'id="part-1"', newText: 'id="first"' };
		for (const oldText of ["missing", "id=“part-11”", "<section"]) {
			await expect(
				call("edit", { path, edits: [first, { oldText, newText: "end" }] }),
			).rejects.toThrow("整次编辑未写入");
		}
		expect(await read()).toBe(original);
		await call("edit", {
			path,
			edits: [first, { oldText: 'id="part-11"', newText: 'id="last"' }],
		});
		expect(await read()).toBe(
			original.replace("part-1", "first").replace("part-11", "last"),
		);
		expect(Buffer.byteLength(original)).toBeGreaterThan(95 * 1024);
		expect(await call("format_html", { path })).toContain("已格式化");
		const formatted = await read();
		expect(formatted.match(/中文/gu)).toHaveLength(12 * 1600);
		expect(formatted.indexOf('id="first"')).toBeLessThan(
			formatted.indexOf('id="last"'),
		);
		expect(await call("diagnose", { paths: [path] })).toContain(
			"未发现语法错误",
		);
		await expect(
			call("append", { path: "../private", content: "x" }),
		).rejects.toThrow();
	} finally {
		await close();
	}
});

it("formats only writable HTML, preserving whitespace-sensitive content and rejecting malformed input without writing", async () => {
	const { root, cwd } = await fixture();
	const { session, close } = await createSessionFactory({
		agentDir: join(root, "agent"),
	})({
		role: "implement",
		prompt: "test",
		cwd,
		tools: ["format_html", "diagnose"],
		writePaths: ["dist/"],
	});
	try {
		const call = invokeTool(session);
		const path = "dist/index.html";
		const file = join(cwd, path);
		const source =
			"<!doctype html><html><head><style>p{color:red}</style></head><body><pre>  A\n  B</pre><textarea> x  y </textarea><script>const count=1;throw Error()</script></body></html>";
		await writeFile(file, source);
		await writeFile(
			join(cwd, "prettier.config.js"),
			"throw Error('workspace config executed')",
		);
		expect(await call("format_html", { path })).toContain("已格式化");
		const formatted = await readFile(file, "utf8");
		expect(formatted).toContain("\n  <head>");
		expect(formatted).toContain("color: red;");
		expect(formatted).toContain("const count = 1;");
		const dom = serialize(parse(formatted));
		expect(dom).toContain("<pre>  A\n  B</pre>");
		expect(dom).toContain("<textarea> x  y </textarea>");
		expect(await call("format_html", { path })).toContain("无需调整");
		expect(await call("diagnose", { paths: [path] })).toContain(
			"未发现语法错误",
		);
		const malformed = "<div><p>broken</aside>";
		await writeFile(file, malformed);
		await expect(call("format_html", { path })).rejects.toThrow();
		expect(await readFile(file, "utf8")).toBe(malformed);
		await writeFile(join(cwd, "brief.html"), source);
		await writeFile(join(cwd, "dist/styles.css"), "p{}");
		for (const path of ["brief.html", "dist/styles.css", "dist/missing.html"]) {
			await expect(call("format_html", { path })).rejects.toThrow();
		}
	} finally {
		await close();
	}
});

it("reports source coordinates across HTML, CSS and classic/module scripts without executing code", async () => {
	const { root, cwd } = await fixture();
	const { session, close } = await createSessionFactory({
		agentDir: join(root, "agent"),
	})({
		role: "implement",
		prompt: "test",
		cwd,
		tools: ["diagnose"],
		writePaths: ["dist/"],
	});
	try {
		const call = invokeTool(session);
		const path = "dist/index.html";
		const check = () =>
			call("diagnose", { paths: [path, "dist/layout.css", "dist/main.js"] });
		await writeFile(
			join(cwd, path),
			[
				"<!doctype html><html><head>",
				"<style>p { color: ; }</style>",
				"<script>const x = ;</script>",
				"</head><body id=a id=b>",
				'<script type="application/json">{ invalid js }</script>',
				'<script type="module">import x from "./x.js"; await x()</script>',
				"</body></html>",
			].join("\r\n"),
		);
		await writeFile(join(cwd, "dist/layout.css"), "body { display: grid");
		await writeFile(join(cwd, "dist/main.js"), "throw new Error();\nlet = ;");
		const problems = await check();
		expect(problems).toContain("index.html:2:");
		expect(problems).toContain("index.html:3:19 [JS]");
		expect(problems).toContain(
			`<script>const x = ;</script>\n${" ".repeat(18)}^`,
		);
		expect(problems).toContain("index.html:4:");
		expect(problems).not.toContain("index.html:5:");
		expect(problems).not.toContain("index.html:6:");
		expect(problems).toContain("layout.css:1:");
		expect(problems).toContain("main.js:2:");
		const line = "  const dealsRail = $('[data-deals-rail']);";
		await writeFile(join(cwd, "dist/main.js"), `\n${line}`);
		const mismatch = await check();
		expect(mismatch).toContain("main.js:2:41 [JS]");
		expect(mismatch).toContain(`${line}\n${" ".repeat(40)}^ 此处为 "]"`);
		await writeFile(
			join(cwd, path),
			"<!doctype html><html><body><ul><li>one<li>two</ul><script>throw Error()</script></body></html>",
		);
		await writeFile(join(cwd, "dist/layout.css"), "body { display: grid; }");
		await writeFile(join(cwd, "dist/main.js"), "export const x = 1;");
		expect(await check()).toContain("未发现语法错误");
		await writeFile(join(cwd, path), "<!doctype html>\n<div><span></div>");
		expect(await check()).toContain(
			"index.html:2:7 [HTML] Unclosed element '<span>'",
		);
		await writeFile(join(root, "outside.js"), "const a = 1;");
		await symlink(join(root, "outside.js"), join(cwd, "dist/link.js"));
		await expect(
			call("diagnose", { paths: ["dist/link.js"] }),
		).rejects.toThrow();
	} finally {
		await close();
	}
});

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
			).toBeUndefined();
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
