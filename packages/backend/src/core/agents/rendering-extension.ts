import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { sandboxedBashTool } from "./bash-sandbox.ts";
import { playwrightMcpServer } from "./browser-mcp.ts";
import {
	type WorkspaceGuardOptions,
	workspaceGuard,
} from "./workspace-guard.ts";

export function sandboxedBashSupported(
	platform: NodeJS.Platform = process.platform,
): boolean {
	return platform !== "win32";
}

export interface RenderingExtensionOptions extends WorkspaceGuardOptions {
	/** Register the installed Playwright MCP server for this agent call. */
	readonly browser?: boolean;
}

/**
 * Project pi extension: direct-tool path guard, the built-in Playwright MCP server, and - on
 * Linux and macOS - an OS-sandboxed bash tool. Windows runs pi's normal shell so the workbench
 * remains usable there without a machine-wide sandbox install.
 */
export function renderingExtension(
	cwd: string,
	options: RenderingExtensionOptions = {},
): ExtensionFactory {
	const guard = workspaceGuard(cwd, options);
	return async (pi) => {
		guard(pi);
		if (sandboxedBashSupported())
			pi.registerTool(sandboxedBashTool(cwd, options));
		if (options.browser === true) {
			const server = await playwrightMcpServer({ cwd });
			pi.registerMcpServer(server.name, server.config);
		}
	};
}
