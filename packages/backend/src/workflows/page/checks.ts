import type { DesignSystem } from "../../core/design/design-system.ts";
import {
	componentEvidence,
	pageCode,
} from "../../core/design/html-components.ts";
import {
	type Check,
	check,
	type Finding,
	runChecks,
} from "../../core/run/checks.ts";
import type { PageState } from "./state.ts";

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
	readonly ux?: string;
	/** Owns colour, type, spacing and component specs. */
	readonly ui?: string;
}

type CheckInput = PageState & { code: () => ReturnType<typeof pageCode> };
export type PageCheck = Check<CheckInput>;

export async function runPageChecks(
	checks: readonly PageCheck[],
	state: PageState,
	workspace: string,
) {
	let code: ReturnType<typeof pageCode> | undefined;
	return runChecks(checks, {
		...state,
		code: () => (code ??= pageCode(state.html, workspace)),
	});
}

export function pageChecks(
	owners: CheckOwners,
	fileBased = false,
	designSystemOf?: () => Promise<DesignSystem | undefined>,
): readonly PageCheck[] {
	const designerRole = owners.designer;
	const brandRole = owners.ui ?? designerRole;
	const requiredExperts = [owners.ux, owners.ui, owners.designer].filter(
		(id): id is string => id !== undefined,
	);
	return [
		...(designSystemOf === undefined
			? []
			: [
					check<CheckInput>(
						"component-library",
						"设计系统组件依赖",
						async ({ code }) => {
							const library = (await designSystemOf())?.components;
							if (!library) return [];
							const { count, missing } = componentEvidence(
								library,
								await code(),
							);
							if (!count) return [];
							return missing.length
								? [
										{
											check: "设计系统组件依赖",
											level: "fail",
											owner: designerRole,
											message: `${missing.length} 个已引用组件缺少样式或交互脚本`,
											evidence: missing.join("；"),
										},
									]
								: [
										{
											check: "设计系统组件依赖",
											level: "pass",
											message: `${count} 个已引用组件的样式与脚本标记齐全`,
										},
									];
						},
					),
				]),
		check<CheckInput>(
			"token-source",
			"颜色来自 token",
			async ({ html, code }) => {
				const linked = fileBased ? [] : (await code()).linked;
				const stripped = [html, ...linked]
					.join("\n")
					.replace(
						/--color-[a-z0-9-]+\s*:\s*#[0-9a-f]{3,8}\s*(?:;|(?=\}))/giu,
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
			},
		),

		check<PageState>("structure", "文档结构可渲染", ({ html }) => {
			// Only what a browser needs to parse a document is required here. Whether the semantics
			// are any good is measured by axe in the browser pass, not by a tag checklist.
			const required = ["<html", "<body"];
			const missing = required.filter((tag) => !html.includes(tag));

			return missing.length === 0
				? [
						{
							check: "文档结构可渲染",
							level: "pass",
							message: "文档骨架完整",
						},
					]
				: [
						{
							check: "文档结构可渲染",
							level: "fail",
							owner: designerRole,
							message: `缺少 ${missing.length} 个文档骨架元素`,
							evidence: missing.join(", "),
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
							owner: owners.ux ?? designerRole,
							message: "缺少 viewport meta",
							evidence: "页面在移动端会按桌面宽度渲染",
						},
					],
		),

		check<CheckInput>(
			"workspace-build",
			"工作目录有构建产物",
			async ({ experts, code }) => {
				const missing = fileBased ? [] : (await code()).missing;
				return missing.length
					? [
							{
								check: "工作目录有构建产物",
								level: "fail",
								owner: designerRole,
								message: "页面引用的样式或脚本无法在交付目录中加载",
								evidence: missing.slice(0, 5).join("、"),
							},
						]
					: experts.built === undefined
						? [
								{
									check: "工作目录有构建产物",
									level: "fail",
									owner: designerRole,
									message: "缺少交付目标指定的产物",
									evidence: "期望专家在交付目标约定的位置产出完整文档",
								},
							]
						: [
								{
									check: "工作目录有构建产物",
									level: "pass",
									message: `采用工作目录产物 ${experts.built}`,
								},
							];
			},
		),

		// Structure and viewport can both pass on an empty shell. What a reader sees is the point,
		// so require real copy before calling a page delivered.
		check<PageState>("page-content", "页面有实质内容", ({ html }) => {
			const text = html
				.replace(/<script\b[\s\S]*?<\/script>/giu, " ")
				.replace(/<style\b[\s\S]*?<\/style>/giu, " ")
				.replace(/<[^>]+>/gu, " ")
				.replace(/\s+/gu, " ")
				.trim();
			const title = /<title>([^<]*)<\/title>/iu.exec(html)?.[1]?.trim() ?? "";

			// Only the reader-visible copy decides this: an envelope with a placeholder title is the
			// fallback for a reply that carried no document, so it fails on the text alone.
			return text.length >= 200
				? [
						{
							check: "页面有实质内容",
							level: "pass",
							message: `可见文本 ${text.length} 字 · 标题「${title || "缺失"}」`,
						},
					]
				: [
						{
							check: "页面有实质内容",
							level: "fail",
							owner: designerRole,
							message: "页面只有骨架，没有实际内容",
							evidence: `可见文本 ${text.length} 字 · 标题「${title || "缺失"}」`,
						},
					];
		}),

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
			} else if (
				designer.trim().length > 0 &&
				experts.built === undefined &&
				!/<[a-z]/iu.test(designer)
			) {
				// Warn only when there is a reply but no HTML at all; with a file written, do not nitpick the prose.
				findings.push({
					check: "专家产出符合职责",
					level: "warn",
					owner: designerRole,
					message: "回复里没有页面代码",
					evidence: "若产物来自文件，可忽略此条",
				});
			}

			for (const role of [owners.ux, owners.ui].filter(
				(id): id is string => id !== undefined,
			)) {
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
