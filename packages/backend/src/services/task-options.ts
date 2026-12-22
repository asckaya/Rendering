import { existsSync } from "node:fs";
import { join } from "node:path";
import { PRODUCT_DIRS } from "../core/config/product-dirs.ts";
import type { RenderingConfig } from "../core/config/spec.ts";
import {
	type TaskOptions,
	taskOptionsSchema,
} from "../core/config/task-options.ts";
import { THEMES } from "../core/design/design-tokens.ts";
import {
	DESIGN_PROVIDERS,
	UI_KITS,
} from "../core/design/integrations/index.ts";
import { TARGETS } from "../core/design/target.ts";
import type { Skill } from "../core/skills/skill-registry.ts";
import { buildTargetsAllowed, offlineMode } from "../utils/env.ts";

export class TaskOptionsError extends Error {}

/** Per-send options are a snapshot; they never mutate application preferences. */
export function taskConfiguration(
	base: RenderingConfig,
	input: unknown,
	skills: readonly Skill[],
) {
	const options = taskOptionsSchema.parse(input);
	const additionalSkills = options.additionalSkills ?? [];
	const documentWorkflow =
		options.taskType === "requirements" ||
		options.taskType === "competitive" ||
		options.taskType === "document";
	const config: RenderingConfig = {
		...base,
		target: options.target ?? base.target,
		designSystem: options.designSystem ?? base.designSystem,
		theme: options.theme ?? base.theme,
		themeMode: options.themeMode ?? base.themeMode,
		fontScale: options.fontScale ?? base.fontScale,
		workflow:
			options.workflow ?? (documentWorkflow ? "documents" : base.workflow),
		template:
			options.template === undefined
				? base.template
				: (options.template ?? undefined),
		uiKit:
			options.uiKit === undefined ? base.uiKit : (options.uiKit ?? undefined),
		designProvider:
			options.designProvider === undefined
				? base.designProvider
				: (options.designProvider ?? undefined),
		designSource:
			options.designSource === undefined
				? base.designSource
				: (options.designSource ?? undefined),
		experts: base.experts.map((expert) => ({
			...expert,
			skills: [...new Set([...expert.skills, ...additionalSkills])],
		})),
	};
	if (!TARGETS.some((item) => item.id === config.target))
		throw new TaskOptionsError("请选择有效的交付目标");
	if (
		offlineMode() &&
		!buildTargetsAllowed() &&
		config.target !== "static-html"
	)
		throw new TaskOptionsError(
			"内网离线部署当前只开放静态 HTML 原型；React/Vue 工程原型还需要前端构建环境，请把交付形式切换为静态 HTML",
		);
	if (!THEMES.some((item) => item.id === config.theme))
		throw new TaskOptionsError("请选择有效的设计主题");
	if (
		config.uiKit &&
		!UI_KITS.some(
			(item) =>
				item.id === config.uiKit && item.targets.includes(config.target),
		)
	)
		throw new TaskOptionsError("所选组件库不支持此交付目标");
	for (const [field, directory] of [
		["designSystem", PRODUCT_DIRS.designSystems],
		["template", PRODUCT_DIRS.templates],
	] as const) {
		const value = options[field];
		if (
			value &&
			(!/^[a-zA-Z0-9_-]+$/.test(value) ||
				!existsSync(join(base.rootDir, directory, value)))
		)
			throw new TaskOptionsError(
				field === "template" ? "所选设计模板不存在" : "所选设计系统不存在",
			);
	}
	if (config.designProvider) {
		const provider = DESIGN_PROVIDERS.find(
			(item) => item.id === config.designProvider?.id,
		);
		if (!provider?.available)
			throw new TaskOptionsError(
				provider?.unavailableReason ?? "所选设计源不存在",
			);
	}
	const available = new Set(skills.map((skill) => skill.meta.name));
	for (const name of additionalSkills)
		if (!available.has(name)) throw new TaskOptionsError(`技能不存在：${name}`);
	return config;
}

export function taskInput(input: string, options: TaskOptions) {
	return options.instructions?.length
		? `${input}\n\n本次设计的补充要求：\n${options.instructions.map((instruction) => `- ${instruction}`).join("\n")}`
		: input;
}
