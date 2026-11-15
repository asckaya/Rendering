import type { Finding } from "./checks.ts";

/**
 * Review panel.
 *
 * Structure follows OpenDesign's Critique Theater: five fixed perspectives score independently
 * and each names must-fix items; convergence needs the threshold plus no must-fix items. Unlike there,
 * no private wire grammar is required — the verdict is plain structured JSON.
 *
 * Why five perspectives: string checks can see a missing h1 but not a weak first screen,
 * a brand colour in the wrong place or empty copy. Fixed perspectives stop every review from looking the same.
 */
export interface PanelRole {
	readonly id: string;
	readonly title: string;
	/** What this perspective looks at, written into its prompt. */
	readonly focus: string;
}

export const PANEL_ROLES: readonly PanelRole[] = [
	{
		id: "designer",
		title: "设计师",
		focus:
			"层级与视觉重量、留白节奏、首屏是否一眼看懂、有没有「AI 味」的廉价装饰",
	},
	{
		id: "brand",
		title: "品牌",
		focus:
			"颜色是否只来自设计系统、主色用量是否克制、Logo 与素材用法是否合规、有没有禁用项",
	},
	{
		id: "critic",
		title: "批评家",
		focus:
			"有没有更简单更好的做法；是否有为了填满而堆砌的区块；信息密度是否失衡",
	},
	{
		id: "a11y",
		title: "无障碍",
		focus:
			"对比度、可点击区域尺寸、语义标签与标题层级、键盘可达性、图片替代文本",
	},
	{
		id: "copy",
		title: "文案",
		focus: "是否占位文案、数据是否具体可信、按钮文案是否动词开头、有没有空话",
	},
];

export interface PanelVerdict {
	readonly role: string;
	readonly score: number;
	readonly mustFix: readonly string[];
	readonly notes: string;
}

export interface CritiqueResult {
	readonly round: number;
	readonly verdicts: readonly PanelVerdict[];
	/** Average score, 0–100. */
	readonly composite: number;
	readonly converged: boolean;
}

export interface CritiqueConfig {
	readonly maxRounds: number;
	/** Convergence threshold: average at or above it with no must-fix items. */
	readonly scoreThreshold: number;
}

export const DEFAULT_CRITIQUE: CritiqueConfig = {
	maxRounds: 2,
	scoreThreshold: 80,
};

/** Review prompts, one per perspective and mutually invisible to avoid anchoring. */
export function panelPrompt(input: {
	readonly role: PanelRole;
	readonly designSystemDoc?: string | undefined;
	readonly brief: string;
	readonly artifact: string;
}): string {
	return [
		`你是「${input.role.title}」视角的评审。`,
		`只看这些：${input.role.focus}。`,
		"",
		"# 需求",
		input.brief,
		"",
		...(input.designSystemDoc === undefined
			? []
			: ["# 设计系统", input.designSystemDoc.slice(0, 2000), ""]),
		"# 待评审页面",
		"```html",
		input.artifact,
		"```",
		"",
		"只输出 JSON，不要任何解释文字：",
		'{"score": 0-100, "mustFix": ["必须改的问题，没有就留空数组"], "notes": "一句话总评"}',
		"",
		"评分标准：80 分以上意味着「可以交付给用户看」，不是「完美」。",
		"mustFix 只放确实会让人一眼看出问题的项，最多三条。",
	].join("\n");
}

/** Parse one reviewer's JSON; unparseable output counts as a low score, never as a pass. */
export function parseVerdict(role: string, text: string): PanelVerdict {
	const start = text.indexOf("{");
	const end = text.lastIndexOf("}");

	if (start !== -1 && end > start) {
		try {
			const parsed = JSON.parse(text.slice(start, end + 1)) as {
				score?: unknown;
				mustFix?: unknown;
				notes?: unknown;
			};
			const score = typeof parsed.score === "number" ? clamp(parsed.score) : 0;
			const mustFix = Array.isArray(parsed.mustFix)
				? parsed.mustFix.map(String).filter((item) => item.trim().length > 0)
				: [];

			return {
				role,
				score,
				mustFix,
				notes: typeof parsed.notes === "string" ? parsed.notes : "",
			};
		} catch {
			// Falls through to the low-score path below.
		}
	}

	return {
		role,
		score: 0,
		mustFix: ["评审没有给出结构化结论"],
		notes: text.slice(0, 120),
	};
}

/** Convergence: average above the threshold and no must-fix items. */
export function converge(
	round: number,
	verdicts: readonly PanelVerdict[],
	config: CritiqueConfig,
): CritiqueResult {
	const composite =
		verdicts.length === 0
			? 0
			: Math.round(
					verdicts.reduce((sum, verdict) => sum + verdict.score, 0) /
						verdicts.length,
				);
	const mustFix = verdicts.flatMap((verdict) => verdict.mustFix);

	return {
		round,
		verdicts,
		composite,
		converged: composite >= config.scoreThreshold && mustFix.length === 0,
	};
}

/** Turn the verdict into checks so repairs can be dispatched by owner. */
export function critiqueFindings(result: CritiqueResult): readonly Finding[] {
	const findings: Finding[] = [
		{
			check: "评审团评分",
			level: result.converged ? "pass" : "fail",
			message: `平均 ${result.composite} 分`,
			evidence: result.verdicts
				.map((verdict) => `${verdict.role} ${verdict.score}`)
				.join(" · "),
			owner: "page-designer",
		},
	];

	for (const verdict of result.verdicts) {
		for (const issue of verdict.mustFix) {
			findings.push({
				check: `评审 · ${verdict.role}`,
				level: "fail",
				message: issue,
				...(verdict.notes.length === 0 ? {} : { evidence: verdict.notes }),
				owner: "page-designer",
			});
		}
	}

	return findings;
}

function clamp(score: number): number {
	if (Number.isNaN(score)) return 0;
	return Math.max(0, Math.min(100, Math.round(score)));
}
