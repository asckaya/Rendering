/**
 * Design tools for experts, not for the pipeline.
 *
 * Figma / Penpot / OpenDesign are **tools in the designer's hands**: the brand expert reads standards,
 * the layout expert reads the board structure, the implementation expert reads component names.
 *
 * Experts use native SDK function tools; tokens come from agentDir credentials and keys never become arguments.
 */
import {
	DESIGN_PROVIDERS,
	resolveDesignProvider,
} from "../integrations/index.ts";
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
}

/** Tool catalog: documentation for experts and the source of the SDK tool names. */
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
