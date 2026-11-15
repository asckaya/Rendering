/**
 * Design tools for experts, not for the pipeline.
 *
 * Figma / Penpot / OpenDesign are **tools in the designer's hands**: the brand expert reads standards,
 * the layout expert reads the board structure, the implementation expert reads component names.
 *
 * Experts use native SDK function tools; the CLI stays an independent debugging entry.
 * Native tools read tokens from agentDir credentials, the CLI from the environment; keys never become arguments.
 */
import { parseArgs } from "node:util";
import {
	DESIGN_PROVIDERS,
	resolveDesignProvider,
} from "../../core/integrations/index.ts";
import type { DesignProvider } from "../integrations/types.ts";

export interface ToolSpec {
	/** Experts reference this name. */
	readonly id: string;
	readonly title: string;
	readonly name: string;
	readonly available: boolean;
	readonly unavailableReason?: string;
	/** One line describing it to the model. */
	readonly description: string;
	/** Standalone CLI debug command with placeholders; never placed in expert prompts. */
	readonly command: string;
	readonly args: readonly string[];
}

/** Tool catalog: documentation for experts and the registry for the CLI. */
export const DESIGN_TOOLS: readonly ToolSpec[] = DESIGN_PROVIDERS.map(
	(provider) => ({
		id: provider.id,
		title: provider.title,
		name: designToolName(provider.id),
		available: provider.available,
		...(provider.unavailableReason
			? { unavailableReason: provider.unavailableReason }
			: {}),
		description: `读取 ${provider.title} 里的设计文件，返回颜色、字体与组件清单`,
		command: `node src/modes/cli/tools.ts ${provider.id} --ref <文件id> [--base <自托管地址>]`,
		args: [
			"--ref 文件 id（Figma 的文件 key、Penpot 的 file-id）",
			"--base 自托管地址（Penpot / OpenDesign 必填）",
		],
	}),
);

/** Matches the SDK registration name; never exposes credentials or service URLs. */
export function designToolName(id: string): string {
	return `design_${id}`;
}

export function requireDesignTools(ids: readonly string[]): DesignProvider[] {
	return [...new Set(ids)].map((id) => {
		const provider = resolveDesignProvider(id);
		if (!provider) throw new Error(`未知设计工具：${id}`);
		if (!provider.available)
			throw new Error(
				provider.unavailableReason ?? `设计工具 ${provider.title} 暂不可用`,
			);
		return provider;
	});
}

/** Render a prompt section so experts know which tools they hold. */
export function describeTools(ids: readonly string[]): string {
	const picked = requireDesignTools(ids);
	if (picked.length === 0) return "";

	return [
		"",
		"本次获准使用的设计读取工具（原生函数调用，返回 JSON）：",
		...picked.map(
			(provider) =>
				`- ${designToolName(provider.id)}：读取 ${provider.title} 的颜色、字体与组件；参数 ref 为文件 id。`,
		),
		"",
		"凭据和服务地址由应用内部处理，不要读取凭据文件或把密钥写入参数。",
		"工具获准使用不代表文件已成功读取；仅按实际返回内容引用设计源。",
	].join("\n");
}

/** CLI entry: `tools.ts <provider> --ref <id> [--base <url>]`. */
export async function runTool(argv: readonly string[]): Promise<number> {
	const [providerId, ...rest] = argv;

	if (providerId === undefined || providerId === "--list") {
		for (const tool of DESIGN_TOOLS)
			console.log(
				`${tool.id}\t${tool.available ? tool.command : tool.unavailableReason}`,
			);
		return 0;
	}

	const provider = resolveDesignProvider(providerId);
	if (provider === undefined) {
		console.error(
			`未知工具：${providerId}；可用：${DESIGN_TOOLS.map((t) => t.id).join(", ")}`,
		);
		return 2;
	}
	if (!provider.available) {
		console.error(
			provider.unavailableReason ?? `设计工具 ${provider.title} 暂不可用`,
		);
		return 2;
	}

	const { values } = parseArgs({
		args: [...rest],
		options: { ref: { type: "string" }, base: { type: "string" } },
		allowPositionals: false,
	});

	if (values.ref === undefined) {
		console.error("缺少 --ref");
		return 2;
	}

	const envName = provider.credentials[0];
	const token = envName === undefined ? undefined : process.env[envName];
	if (token === undefined || token.length === 0) {
		console.error(`缺少令牌：设置环境变量 ${envName ?? "<PROVIDER>_TOKEN"}`);
		return 3;
	}

	const payload = await provider.fetch({
		ref: values.ref,
		token,
		...(values.base === undefined ? {} : { baseUrl: values.base }),
	});

	console.log(JSON.stringify(payload, null, 2));
	return 0;
}
