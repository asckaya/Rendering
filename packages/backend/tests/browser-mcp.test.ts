import { expect, it } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	browserPrefix,
	browserTools,
	openBrowserPreview,
	playwrightMcpServer,
} from "../src/core/agents/browser-mcp.ts";
import { createSessionFactory } from "../src/core/agents/pi-session.ts";
import {
	defaultBrowserConcurrency,
	limitBrowsers,
	reserveBrowser,
} from "../src/core/infra/cdp.ts";

it("restricts the installed Playwright command to an isolated origin and explicit tools", async () => {
	const scratch = await mkdtemp(join(tmpdir(), "playwright-config-"));
	try {
		const server = await playwrightMcpServer({
			cwd: scratch,
			headers: {},
			origin: "http://127.0.0.1:54321",
			runtimePath: "/fake/node",
			cliPath: "/fake/cli",
			executablePath: "/fake/chrome",
		});
		expect(server.config).toMatchObject({
			cwd: scratch,
			exposure: "hidden",
			toolExposure: { browser_navigate: "direct", browser_snapshot: "direct" },
		});
		if (!("args" in server.config)) throw new Error("expected stdio");
		expect(server.config.args).toContain("--block-service-workers");
		expect(server.config.args).toContain("http://127.0.0.1:54321");
		expect(server.config.args).not.toContain(
			"--allow-unrestricted-file-access",
		);
	} finally {
		await rm(scratch, { recursive: true, force: true });
	}
});

async function openPage(cwd: string, label: string) {
	await mkdir(join(cwd, "dist"), { recursive: true });
	await writeFile(
		join(cwd, "dist/index.html"),
		`<button onclick="this.textContent='clicked-${label}'">Open-${label}</button><script>console.error('fixture-${label}')</script>`,
	);
	await writeFile(join(cwd, "private.txt"), "outside");
	await symlink(join(cwd, "private.txt"), join(cwd, "dist/leak.txt"));
	const request = {
		role: "review",
		prompt: "test",
		cwd,
		readOnly: true,
		preview: "dist" as const,
		tools: ["read", "browser"],
	};
	const browser = await openBrowserPreview(request);
	if (!browser) throw new Error("missing preview");
	const { session, close } = await createSessionFactory({
		agentDir: join(cwd, "agent"),
	})(request, browser);
	try {
		await session.extensionRunner.emitBeforeAgentStart(
			{ messageType: "user", prompt: "fixture" },
			{ cwd },
		);
		const active = session.getActiveToolNames().sort();
		expect(active).toEqual(
			["read", ...browserTools.map((name) => browserPrefix + name)].sort(),
		);
		expect(session.getCallableToolNames().sort()).toEqual(active);
		const guard = (name: string, input: Record<string, unknown>) =>
			session.extensionRunner.emitToolCall({
				type: "tool_call",
				toolName: browserPrefix + name,
				toolCallId: name,
				input,
			});
		async function invoke(name: string, input: Record<string, unknown> = {}) {
			expect(await guard(name, input)).toBeUndefined();
			const tool = session.agent.state.tools.find(
				(tool) => tool.name === browserPrefix + name,
			);
			if (!tool) throw new Error(name);
			return JSON.stringify((await tool.execute(name, input)).content);
		}
		return {
			browser,
			guard,
			invoke,
			async [Symbol.asyncDispose]() {
				await close();
				await browser[Symbol.asyncDispose]();
			},
		};
	} catch (error) {
		await close();
		await browser[Symbol.asyncDispose]();
		throw error;
	}
}

it("concurrent read-only pi sessions see separate pages, browsers and output directories", async () => {
	const cwd = await mkdtemp(join(tmpdir(), "rendering-playwright-sdk-"));
	limitBrowsers(2);
	try {
		await using a = await openPage(join(cwd, "a"), "one");
		{
			await using b = await openPage(join(cwd, "b"), "two");
			expect(a.browser.cwd).not.toBe(b.browser.cwd);
			expect((await fetch(a.browser.url)).status).toBe(403);
			expect(
				(await fetch(a.browser.url, { headers: b.browser.headers })).status,
			).toBe(403);
			expect(
				(
					await fetch(`${a.browser.origin}/leak.txt`, {
						headers: a.browser.headers,
					})
				).status,
			).toBe(403);
			expect(
				(
					await fetch(`${a.browser.origin}/private.txt`, {
						headers: a.browser.headers,
					})
				).status,
			).toBe(404);
			for (const url of [
				b.browser.url,
				"file:///etc/hosts",
				"http://127.0.0.1:9999/",
				`${a.browser.origin}/other.html`,
				"https://example.com",
			])
				expect(await a.guard("browser_navigate", { url })).toMatchObject({
					block: true,
				});
			expect(
				await a.guard("browser_take_screenshot", { filename: "x.html" }),
			).toMatchObject({ block: true });
			expect(
				await a.guard("browser_evaluate", { function: "()=>1" }),
			).toMatchObject({ block: true });
			await Promise.all(
				[a, b].map(async (p) => {
					expect(
						await p.invoke("browser_navigate", { url: p.browser.url }),
					).toContain("page.goto");
				}),
			);
			expect(await a.invoke("browser_snapshot")).toContain("Open-one");
			expect(await b.invoke("browser_snapshot")).toContain("Open-two");
			await b.invoke("browser_click", { target: "button" });
			expect(await b.invoke("browser_snapshot")).toContain("clicked-two");
		}
		expect(await a.invoke("browser_snapshot")).toContain("Open-one");
		expect(
			await a.invoke("browser_console_messages", { level: "error" }),
		).toContain("fixture-one");
		expect(
			await a.invoke("browser_take_screenshot", { type: "png" }),
		).toContain("image/png");
	} finally {
		limitBrowsers(defaultBrowserConcurrency());
		await rm(cwd, { recursive: true, force: true });
	}
}, 30000);

it("a cancelled browser wait is released without starting a page or blocking the next user", async () => {
	limitBrowsers(1);
	const active = reserveBrowser();
	await active.ready;
	const ctrl = new AbortController();
	const waiting = reserveBrowser(ctrl.signal);
	const next = reserveBrowser();
	try {
		ctrl.abort(new Error("cancelled"));
		await expect(waiting.ready).rejects.toThrow("cancelled");
		active.release();
		await next.ready;
	} finally {
		active.release();
		waiting.release();
		next.release();
		limitBrowsers(defaultBrowserConcurrency());
	}
});
