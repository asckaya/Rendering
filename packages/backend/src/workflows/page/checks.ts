import { type Check, check, type Finding } from "../../core/run/checks";
import type { PageState } from "./state";

/**
 * Page checks.
 *
 * Every finding carries `owner`: the expert it goes back to.
 * Findings without an owner (whole-page structure) go to page-designer, which owns the skeleton.
 */
export interface CheckOwners {
	/** Owns the delivered document: semantics, structure, markup. */
	readonly designer: string;
	/** Owns information architecture, flow, block order and breakpoints. */
	readonly ux: string;
	/** Owns colour, type, spacing and component specs. */
	readonly ui: string;
}

export function pageChecks(
	owners: CheckOwners,
	fileBased = false,
): readonly Check<PageState>[] {
	const designerRole = owners.designer;
	const brandRole = owners.ui;
	const requiredExperts = [owners.ux, owners.ui, owners.designer];
	return [
		check<PageState>("token-source", "颜色来自 token", ({ html }) => {
			const stripped = html.replace(
				/--color-[a-z-]+:\s*#[0-9a-f]{3,8};/giu,
				"",
			);
			const hardcoded = stripped.match(/#[0-9a-f]{6}\b/giu);

			return hardcoded && hardcoded.length > 0
				? [
						{
							check: "颜色来自 token",
							level: "warn",
							owner: brandRole,
							message: `发现 ${hardcoded.length} 处硬编码色值`,
							evidence: hardcoded.slice(0, 3).join(", "),
						},
					]
				: [
						{
							check: "颜色来自 token",
							level: "pass",
							message: "未发现硬编码色值",
							evidence: "仅使用 --color-* 变量",
						},
					];
		}),

		check<PageState>("structure", "页面结构完整", ({ html }) => {
			// The template was removed: only a valid document with one main heading is required; header/footer are the agent's call.
			const required = ["<html", "<body", "<h1"];
			const missing = required.filter((tag) => !html.includes(tag));

			if (missing.length > 0) {
				return [
					{
						check: "页面结构完整",
						level: "fail",
						owner: designerRole,
						message: `缺少 ${missing.length} 个必备元素`,
						evidence: missing.join(", "),
					},
				];
			}

			const soft = ["<main", "<header", "<footer"].filter(
				(tag) => !html.includes(tag),
			);
			return soft.length === 0
				? [
						{
							check: "页面结构完整",
							level: "pass",
							message: "文档结构与语义骨架齐全",
						},
					]
				: [
						{
							check: "页面结构完整",
							level: "warn",
							owner: designerRole,
							message: `缺少 ${soft.length} 个语义区块`,
							evidence: soft.join(", "),
						},
					];
		}),

		check<PageState>("viewport", "响应式断点", ({ html }) =>
			html.includes("width=device-width")
				? [{ check: "响应式断点", level: "pass", message: "已声明 viewport" }]
				: [
						{
							check: "响应式断点",
							level: "fail",
							owner: owners.ux,
							message: "缺少 viewport meta",
							evidence: "页面在移动端会按桌面宽度渲染",
						},
					],
		),

		check<PageState>("no-inline-style", "不含内联样式", ({ html }) => {
			// Judge the delivered page, not a design draft.
			// Note: a <style> block is allowed (inline CSS is the delivery requirement);
			// what must be rejected is a style="..." attribute on elements.
			const offenders = [
				...html.matchAll(/<([a-z][\w-]*)\b[^>]*\sstyle=/giu),
			].map((match) => match[1] ?? "");

			return offenders.length === 0
				? [
						{
							check: "不含内联样式",
							level: "pass",
							message: "页面没有元素级 style",
						},
					]
				: [
						{
							check: "不含内联样式",
							level: "fail" as const,
							owner: designerRole,
							message: `${offenders.length} 个元素用了 style 属性`,
							evidence: [...new Set(offenders)].slice(0, 5).join(" · "),
						},
					];
		}),

		check<PageState>("workspace-build", "工作目录有构建产物", ({ experts }) =>
			experts.built === undefined
				? [
						{
							check: "工作目录有构建产物",
							level: "warn",
							owner: designerRole,
							message: "没有可运行的完整页面产物，用的是最小信封",
							evidence: "期望专家在交付目标约定的位置产出完整文档",
						},
					]
				: [
						{
							check: "工作目录有构建产物",
							level: "pass",
							message: `采用工作目录产物 ${experts.built}`,
						},
					],
		),

		check<PageState>("expert-contract", "专家产出符合职责", ({ experts }) => {
			const findings: Finding[] = [];
			const designer = experts[designerRole] ?? "";

			// File output wins: a written page counts as delivery, regardless of the chat text.
			if (designer.trim().length === 0 && experts.built === undefined) {
				findings.push({
					check: "专家产出符合职责",
					level: "fail",
					owner: designerRole,
					message: "生成设计页面专家没有产出内容",
					evidence: "既没有页面代码也没有交付物",
				});
			} else if (designer.trim().length > 0 && !/<[a-z]/iu.test(designer)) {
				// Warn only when there is a reply but no HTML at all; with a file written, do not nitpick the prose.
				findings.push({
					check: "专家产出符合职责",
					level: "warn",
					owner: designerRole,
					message: "回复里没有页面代码",
					evidence: "若产物来自文件，可忽略此条",
				});
			}

			for (const role of [owners.ux, owners.ui]) {
				if (!experts[role]?.trim())
					findings.push({
						check: "专家产出符合职责",
						level: "warn",
						owner: role,
						message: `设计专家 ${role} 没有产出`,
						evidence: "本次团队中实际参与的专家应有可查看的产出",
					});
			}

			return findings.length > 0
				? findings
				: [
						{
							check: "专家产出符合职责",
							level: "pass",
							message: "各专家都落在职责范围内",
						},
					];
		}),

		check<PageState>("experts", "专家意见已采纳", ({ experts }) => {
			// File-based targets (React/Vue): experts write code files, so chat text is not the delivery.
			if (fileBased) {
				return [
					{
						check: "专家意见已采纳",
						level: "pass",
						message: "文件型目标：以工作目录产物为准",
						evidence: experts.built ?? "",
					},
				];
			}

			const missing = requiredExperts.filter(
				(id) =>
					!experts[id] && !(id === designerRole && experts.built !== undefined),
			);

			return missing.length === 0
				? [
						{
							check: "专家意见已采纳",
							level: "pass",
							message: `${requiredExperts.length} 位专家均有产出`,
						},
					]
				: [
						{
							check: "专家意见已采纳",
							level: "warn",
							message: `${missing.length} 位专家无产出`,
							evidence: missing.join(", "),
						},
					];
		}),
	];
}
