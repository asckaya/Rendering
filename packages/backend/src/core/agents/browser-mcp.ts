import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, join } from "node:path";
import type { McpServerEntry } from "@earendil-works/pi-coding-agent";
import { chromeHeadlessShellExecutable } from "../infra/cdp.ts";

export interface PlaywrightMcpOptions {
	readonly cwd: string;
	readonly executablePath?: string;
	readonly runtimePath?: string;
	readonly cliPath?: string;
}

const VIEWPORT = "1440x900";

/**
 * The browser tool exposed to agents is Playwright's own MCP server. It uses the browser that
 * browser checks already installed; agents never download or install a second copy.
 */
export async function playwrightMcpServer(
	options: PlaywrightMcpOptions,
): Promise<McpServerEntry> {
	const outputDir = join(options.cwd, "review", "browser");
	mkdirSync(outputDir, { recursive: true });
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
				"--ignore-roots",
				"--allow-unrestricted-file-access",
				"--browser",
				"chromium",
				"--executable-path",
				options.executablePath ?? (await chromeHeadlessShellExecutable()),
				"--viewport-size",
				VIEWPORT,
				"--output-dir",
				outputDir,
				"--timeout-action",
				"5000",
				"--timeout-navigation",
				"15000",
			],
			cwd: options.cwd,
			exposure: "direct",
			description:
				"平台自带的浏览器工具：直接打开当前页面、交互、读取快照与控制台；无需安装或下载。",
			toolExposure: {
				browser_run_code_unsafe: "hidden",
				browser_file_upload: "hidden",
			},
			timeout: 120,
		},
	};
}

function playwrightCliPath(): string {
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
