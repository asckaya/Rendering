import { statSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { McpServerEntry } from "@earendil-works/pi-coding-agent";
import { chromeHeadlessShellExecutable, reserveBrowser } from "../infra/cdp.ts";
import { servePreview } from "../infra/preview-server.ts";
import type { AgentRequest } from "./agent-runtime.ts";

export interface PlaywrightMcpOptions {
	readonly cwd: string;
	readonly origin: string;
	readonly headers: Record<string, string>;
	readonly executablePath?: string;
	readonly runtimePath?: string;
	readonly cliPath?: string;
}

export const browserTools = [
	"browser_navigate",
	"browser_snapshot",
	"browser_click",
	"browser_type",
	"browser_press_key",
	"browser_select_option",
	"browser_hover",
	"browser_resize",
	"browser_console_messages",
	"browser_network_requests",
	"browser_take_screenshot",
];
export const browserPrefix = "mcp__playwright__";
const VIEWPORT = "1440x900";

/**
 * The browser tool exposed to agents is Playwright's own MCP server. It uses the browser that
 * browser checks already installed; agents never download or install a second copy.
 */
export async function playwrightMcpServer(
	options: PlaywrightMcpOptions,
): Promise<McpServerEntry> {
	const configPath = join(options.cwd, "playwright.json");
	await writeFile(
		configPath,
		JSON.stringify({
			browser: { contextOptions: { extraHTTPHeaders: options.headers } },
		}),
		{ mode: 0o600 },
	);
	return {
		name: "playwright",
		source: "builtin:playwright",
		scope: "extension",
		config: {
			command: options.runtimePath ?? playwrightRuntime(),
			args: [
				options.cliPath ?? playwrightCliPath(),
				"mcp",
				"--headless",
				"--isolated",
				"--config",
				configPath,
				"--ignore-roots",
				"--allowed-origins",
				options.origin,
				"--block-service-workers",
				"--no-webmcp",
				"--snapshot-mode",
				"none",
				"--image-responses",
				"only",
				"--browser",
				"chromium",
				"--executable-path",
				options.executablePath ?? (await chromeHeadlessShellExecutable()),
				"--viewport-size",
				VIEWPORT,
				"--output-dir",
				options.cwd,
				"--timeout-action",
				"5000",
				"--timeout-navigation",
				"15000",
			],
			cwd: options.cwd,
			exposure: "hidden",
			description:
				"仅调试本次页面预览。快照、截图和日志直接返回，不传 filename。",
			toolExposure: Object.fromEntries(
				browserTools.map((name) => [name, "direct" as const]),
			),
			timeout: 30,
		},
	};
}

function playwrightCliPath(): string {
	if (Bun.main.startsWith("/$bunfs/"))
		return join(dirname(process.execPath), "playwright", "cli.js");
	const require = createRequire(import.meta.url);
	try {
		return require.resolve("@playwright/test/cli");
	} catch {
		throw new Error(
			"缺少 Playwright：请运行 bun install；浏览器核验通过平台浏览器工具完成",
		);
	}
}

function playwrightRuntime(): string {
	const node = Bun.which("node");
	if (node !== null && node.length > 0) return node;
	const executable = basename(process.execPath).toLowerCase();
	if (executable === "bun" || executable === "node") return process.execPath;
	throw new Error("Playwright 浏览器工具需要 node 或 bun 运行时");
}

/** The browser owns disposable output and never uses the task directory as its MCP root. */
export async function openBrowserPreview(request: AgentRequest) {
	if (!request.preview || !request.tools?.includes("browser")) return;
	const cwd = request.cwd;
	if (!cwd) throw new Error("页面预览需要任务工作目录");
	const build = request.preview === "vite";
	if (build && (request.readOnly || !request.writePaths?.includes("src/")))
		throw new Error("仅源码实现阶段可构建预览");
	const directory = build ? `.preview-${crypto.randomUUID()}` : "dist";
	const scratch = await mkdtemp(join(tmpdir(), "rendering-playwright-"));
	const server = servePreview(cwd, directory);
	let reservation: ReturnType<typeof reserveBrowser> | undefined;
	let pending: Promise<void> | undefined;
	let ready = false;
	return {
		origin: server.url,
		headers: server.headers,
		cwd: scratch,
		url: `${server.url}/index.html`,
		invalidate() {
			pending = undefined;
			ready = false;
		},
		async prepare() {
			if (build) {
				const { buildVite } = await import("../infra/build-sandbox.ts");
				pending ??= buildVite(cwd, request.signal, directory);
				await pending;
			}
			if (
				!statSync(join(cwd, directory, "index.html"), {
					throwIfNoEntry: false,
				})?.isFile()
			)
				throw new Error("预览入口尚未生成，请先完成页面。");
			reservation ??= reserveBrowser(request.signal);
			await reservation.ready;
			ready = true;
		},
		get ready() {
			return ready;
		},
		async [Symbol.asyncDispose]() {
			reservation?.release();
			await server.close();
			await rm(scratch, { recursive: true, force: true });
			if (build)
				await rm(join(cwd, directory), { recursive: true, force: true });
		},
	};
}
export type BrowserPreview = NonNullable<
	Awaited<ReturnType<typeof openBrowserPreview>>
>;
