import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type {
	LoadedMcpConfig,
	McpServerConfig,
	McpServerEntry,
} from "@earendil-works/pi-coding-agent";
import { isMissingPath } from "../../utils/errors.ts";

/** A `mcp.json` problem: missing file, broken JSON, or a server the expert asked for that is not configured. */
export class McpConfigError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "McpConfigError";
	}
}

/**
 * Servers one expert may use, from the `mcp.json` pi reads. pi owns connecting, tools and reconnects;
 * this narrows the list to what the expert was granted and declares the tools directly.
 */
export async function selectMcpServers(
	agentDir: string,
	names: readonly string[],
): Promise<LoadedMcpConfig> {
	if (names.length === 0) return { servers: [], errors: [] };

	const path = join(agentDir, "mcp.json");
	const raw = await readFile(path, "utf8").catch((error: unknown) => {
		if (isMissingPath(error))
			throw new McpConfigError(
				`专家要用的 MCP 服务器 ${names.join("、")} 没有配置：${path} 不存在`,
			);
		throw error;
	});

	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		throw new McpConfigError(`${path} 不是合法 JSON`);
	}
	const servers = (parsed as { mcpServers?: unknown } | null)?.mcpServers;
	if (typeof servers !== "object" || servers === null)
		throw new McpConfigError(`${path} 缺少 mcpServers 字段`);

	const entries = names.map((name) => {
		const config = (servers as Record<string, unknown>)[name];
		if (typeof config !== "object" || config === null)
			throw new McpConfigError(`${path} 里没有 MCP 服务器：${name}`);
		return {
			name,
			config: { ...(config as McpServerConfig), exposure: "direct" },
			source: path,
			scope: "global",
		} satisfies McpServerEntry;
	});

	return { servers: entries, errors: [], autoEnableCodemode: false };
}
