import type { Tokens } from "../../core/design/design-tokens.ts";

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

interface DesignBlock {
	readonly name: string;
	readonly blocks: readonly string[];
	readonly note?: string;
}

interface DesignComponent {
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

/**
 * Implementation contract per delivery target, handed to the code stage.
 *
 * These are mechanisms (where the file goes, how tokens reach the page) plus principles
 * (usable on every device, accessible). Specific bans belong to the design system, not here.
 */
export type ThemeMode = "light" | "dark" | "auto";

export function deliveryRules(
	target: { readonly id: string },
	tokens: Tokens,
	devices: readonly {
		readonly title: string;
		readonly displayFeature?: unknown;
	}[],
	themeMode: ThemeMode = "auto",
): readonly string[] {
	const appearance =
		themeMode === "light"
			? '页面外观为浅色：<html> 固定 data-theme="light"，不要用 prefers-color-scheme 自动切到深色；明暗令牌同构，不复制结构。'
			: themeMode === "dark"
				? '页面外观为深色：<html> 固定 data-theme="dark"，不要用 prefers-color-scheme 自动切回浅色；明暗令牌同构，不复制结构。'
				: "明暗两种外观共用一套令牌：跟随系统 prefers-color-scheme 切换，不复制结构。";
	const base = [
		`主色 var(--color-brand-primary) = ${tokens.color["brand-primary"] ?? ""}`,
		"颜色取 var(--color-*)。设计系统之外的色值需要理由，写进交付说明。",
		appearance,
		`目标设备档：${devices
			.map((device) =>
				device.displayFeature === undefined
					? device.title
					: `${device.title}（含铰链）`,
			)
			.join(" / ")}。每一档都要能完成主任务，横竖屏与折叠状态都算。`,
		"无障碍按 WCAG 2.2 AA：语义结构、对比度、键盘可达、控件有名称；判定以 axe 结果为准。",
		"字号与间距用相对单位（rem / clamp），用户放大字号时不破版。",
	];

	if (target.id === "arkts")
		return [
			"在 entry/src/main/ets/ 下编写 ArkTS 页面和组件。保留工程结构，注明需要在 DevEco 中验证的交互和设备。",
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

	const entry = target.id === "react-vite" ? "App.jsx" : "App.vue";
	return [
		`在 src/${entry} 创建或修改页面，按需拆分组件。平台通过 Vite 生成 dist/。`,
		...base,
	];
}

export function pointerPrompt(options: {
	readonly role: string;
	readonly read: readonly string[];
	readonly write?: readonly string[];
	readonly extra?: readonly string[];
}): string {
	return [
		`你是${options.role}。`,
		"",
		options.write
			? "先读这些文件："
			: "仅在检查证据不足时，按问题定位以下文件中的相关片段。",
		...options.read.map((file) => `- ${file}`),
		"",
		...(options.write
			? ["把结果写到：", ...options.write.map((file) => `- ${file}`)]
			: ["只读核对。直接回复结论，由工作流保存报告。"]),
		"",
		...(options.extra ?? []),
		...(options.write ? ["完成后用一句话说明你写了什么。"] : []),
	].join("\n");
}
