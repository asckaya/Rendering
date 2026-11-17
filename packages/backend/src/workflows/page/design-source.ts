import type { Tokens } from "../../core/design/design-tokens";

/**
 * Design source: the sole output of the design stage and the sole input of the code stage.
 *
 * It is the first deliverable — design tokens plus layout and component specs.
 * Design first, code second; otherwise the code stage improvised from scratch.
 */
export interface DesignSource {
	readonly tokens: Readonly<Record<string, string>>;
	readonly layout: readonly DesignBlock[];
	readonly components: readonly DesignComponent[];
	readonly copy: Readonly<Record<string, string>>;
	readonly notes: readonly string[];
}

export interface DesignBlock {
	readonly name: string;
	readonly blocks: readonly string[];
	readonly note?: string;
}

export interface DesignComponent {
	readonly name: string;
	readonly fields: readonly string[];
	readonly count?: number;
}

export function emptyDesignSource(tokens: Tokens): DesignSource {
	return {
		tokens: { ...tokens.color },
		layout: [],
		components: [],
		copy: {},
		notes: [],
	};
}

/** Implementation rules per delivery target, handed to the code stage. */
export function deliveryRules(
	target: { readonly id: string },
	tokens: Tokens,
): readonly string[] {
	const base = [
		`主色 var(--color-brand-primary) = ${tokens.color["brand-primary"] ?? ""}`,
		"颜色一律取 var(--color-*)，不要写死色值。",
		'明暗双模式：暗色由 [data-theme="dark"] 与 prefers-color-scheme 切换，不要另写一套结构。',
		"断点 1440 / 768 / 375 三档都要成立，375 下不得横向滚动。",
		"无障碍基线：语义标签、标题不跳级、图片有 alt、控件有关联 label。",
	];

	if (target.id === "static-html") {
		return [
			"",
			"交付要求：",
			"1. 直接写 dist/index.html，必须是完整文档（<!DOCTYPE html> + <html> + <head> + <body>）。",
			"   文件较长时分段写：先写骨架，再用 edit 补样式与内容，不要试图一次写完。",
			"2. 用 <style> 内联 CSS，不要外链资源，离线可打开。",
			...base,
		];
	}

	return [
		"",
		"交付要求：",
		"1. 工程已就绪（vite），入口是 src/App.jsx（Vue 为 src/App.vue），可自由增删改 src 下的文件。",
		"2. 组件拆分合理，重复结构用数组 + map。",
		...base,
	];
}

/**
 * Pointer prompt: it only says which file to read and where to write;
 * the details live in `brief.md` and are not repeated in the prompt.
 */
export function pointerPrompt(options: {
	readonly role: string;
	readonly read: readonly string[];
	readonly write: readonly string[];
	readonly extra?: readonly string[];
	/** Design-tool instructions for this role, from expert.designTools. */
	readonly tools?: string;
}): string {
	return [
		`你是${options.role}。`,
		"",
		"先读这些文件：",
		...options.read.map((file) => `- ${file}`),
		"",
		"把结果写到：",
		...options.write.map((file) => `- ${file}`),
		"",
		...(options.extra ?? []),
		...(options.tools === undefined || options.tools.length === 0
			? []
			: [options.tools]),
		"",
		"要求：",
		"- 你可以用 bash 看目录、读文件、跑命令验证，不要凭空猜测已有内容。",
		"- 不要修改不属于你的文件。",
		"- 完成后用一句话说明你写了什么。",
	].join("\n");
}
