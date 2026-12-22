import { describe, expect, it } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { playwrightMcpServer } from "../src/core/agents/browser-mcp.ts";
import {
	renderingExtension,
	sandboxedBashSupported,
} from "../src/core/agents/rendering-extension.ts";

describe("built-in Playwright MCP server", () => {
	it("runs the installed MCP command with the installed headless shell and workspace output", async () => {
		const cwd = await mkdtemp(join(tmpdir(), "rendering-browser-mcp-"));
		const server = await playwrightMcpServer({
			cwd,
			executablePath: "/fake/chrome-headless-shell",
			runtimePath: "/fake/node",
			cliPath: "/fake/playwright/cli.js",
		});
		expect(server).toMatchObject({
			name: "playwright",
			source: "builtin:playwright",
			scope: "extension",
			config: {
				command: "/fake/node",
				cwd,
				exposure: "direct",
				toolExposure: {
					browser_run_code_unsafe: "hidden",
					browser_file_upload: "hidden",
				},
			},
		});
		if (server.config === undefined || !("args" in server.config))
			throw new Error("expected stdio config");
		expect(server.config.args).toEqual([
			"/fake/playwright/cli.js",
			"mcp",
			"--headless",
			"--isolated",
			"--ignore-roots",
			"--allow-unrestricted-file-access",
			"--browser",
			"chromium",
			"--executable-path",
			"/fake/chrome-headless-shell",
			"--viewport-size",
			"1440x900",
			"--output-dir",
			join(cwd, "review", "browser"),
			"--timeout-action",
			"5000",
			"--timeout-navigation",
			"15000",
		]);
		expect(existsSync(join(cwd, "review", "browser"))).toBe(true);
	});
});

describe("rendering pi extension", () => {
	it("keeps Windows development free of the POSIX bash sandbox", () => {
		expect(sandboxedBashSupported("win32")).toBe(false);
		expect(sandboxedBashSupported("linux")).toBe(true);
		expect(sandboxedBashSupported("darwin")).toBe(true);
	});

	it("registers the Playwright MCP server and enforces the workspace guard on tool calls", async () => {
		const previous = process.env.PUPPETEER_EXECUTABLE_PATH;
		process.env.PUPPETEER_EXECUTABLE_PATH = process.execPath;
		try {
			const cwd = await mkdtemp(join(tmpdir(), "rendering-extension-"));
			const servers = new Map<string, Record<string, unknown>>();
			const registeredTools: Record<string, unknown>[] = [];
			const handlers = new Map<
				string,
				(event: {
					toolName: string;
					input: Record<string, unknown>;
				}) => { block: true; reason: string } | undefined
			>();
			const pi = {
				on: (
					event: string,
					handler: (event: {
						toolName: string;
						input: Record<string, unknown>;
					}) => { block: true; reason: string } | undefined,
				) => {
					handlers.set(event, handler);
				},
				registerMcpServer: (name: string, config: Record<string, unknown>) => {
					servers.set(name, config);
				},
				registerTool: (tool: Record<string, unknown>) => {
					registeredTools.push(tool);
				},
			};
			await renderingExtension(cwd, { browser: true })(pi as never);
			expect([...servers.keys()]).toEqual(["playwright"]);
			expect(registeredTools.map((tool) => tool.name)).toEqual(["bash"]);
			const server = servers.get("playwright");
			expect(server).toMatchObject({
				exposure: "direct",
				toolExposure: {
					browser_run_code_unsafe: "hidden",
					browser_file_upload: "hidden",
				},
			});
			const guard = handlers.get("tool_call");
			expect(
				guard?.({
					toolName: "read",
					input: { path: "/etc/passwd" },
				})?.block,
			).toBe(true);
			expect(
				guard?.({
					toolName: "read",
					input: { path: join(cwd, "index.html") },
				}),
			).toBeUndefined();
		} finally {
			if (previous === undefined) delete process.env.PUPPETEER_EXECUTABLE_PATH;
			else process.env.PUPPETEER_EXECUTABLE_PATH = previous;
		}
	});
});
