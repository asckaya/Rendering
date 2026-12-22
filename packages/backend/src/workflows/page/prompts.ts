import { z } from "zod";
import { RenderingError } from "../../core/run/errors.ts";
import { DEFAULT_MAX_PER_STAGE } from "../../core/skills/matching-policy.ts";
import type { Skill } from "../../core/skills/skill-registry.ts";

/** Optional agent stages: any subset of them can be asked for, from "only the structure" to a small fix. */
const STAGES = [
	"discover",
	"business",
	"brand",
	"ux",
	"ui",
	"implement",
	"review",
	"critique",
	"refine",
] as const;
export type Stage = (typeof STAGES)[number];

const routeSchema = z
	.object({
		kind: z.enum(["page", "prototype", "review", "research"]),
		mode: z.enum(["create", "modify", "inspect", "research"]),
		stages: z.array(z.enum(STAGES)).nonempty(),
		reason: z.string().trim().min(1),
		skills: z.record(z.string(), z.array(z.string().trim().min(1))).default({}),
	})
	.refine(
		({ kind, mode }) =>
			!["research", "review"].includes(kind) ||
			["inspect", "research"].includes(mode),
		{ message: "检查和研究任务必须使用只读模式" },
	);
export type RoutePlan = Readonly<z.output<typeof routeSchema>>;
/**
 * Skills actually attached to this run.
 *
 * `dropped` keeps the router's misses visible: a name that is not in the registry is reported,
 * never silently substituted with a lookalike.
 */
export interface SkillPlan {
	readonly byStage: Readonly<Record<string, readonly string[]>>;
	readonly dropped: readonly string[];
	readonly reason: string;
	/** Skills a human could have picked; the router sees this whole list. */
	readonly catalogSize: number;
}

function isStage(id: string): id is Stage {
	return STAGES.some((stage) => stage === id);
}

/** Internal tasks and delivery checks are independent of the router's expert selection. */
export function wantsStage(route: RoutePlan | undefined, id: string): boolean {
	return (
		!route ||
		!isStage(id) ||
		id === "review" ||
		id === "refine" ||
		route.stages.includes(id)
	);
}

/** Per-stage cap comes from policy; a stage with ten skills is a stage with no focus. */
export function planSkills(
	requested: Readonly<Record<string, readonly string[]>>,
	catalog: readonly Skill[],
	reason: string,
	maxPerStage = DEFAULT_MAX_PER_STAGE,
): SkillPlan {
	const known = new Set(catalog.map((skill) => skill.meta.name));
	const byStage: Record<string, readonly string[]> = {};
	const dropped: string[] = [];

	for (const [stage, names] of Object.entries(requested)) {
		if (!isStage(stage)) {
			dropped.push(`${stage}（未知阶段）`);
			continue;
		}
		const accepted: string[] = [];
		for (const name of names) {
			if (!known.has(name)) {
				dropped.push(`${stage}:${name}（技能库没有）`);
				continue;
			}
			if (accepted.includes(name)) continue;
			if (accepted.length >= maxPerStage) {
				dropped.push(`${stage}:${name}（超过每阶段 ${maxPerStage} 个）`);
				continue;
			}
			accepted.push(name);
		}
		if (accepted.length > 0) byStage[stage] = accepted;
	}

	return { byStage, dropped, reason, catalogSize: catalog.length };
}

export function routePrompt(
	input: string,
	skills: readonly Skill[],
	continuationSource?: string,
): string {
	const catalog = skills
		.map((skill) => `- ${skill.meta.name}：${skill.meta.description}`)
		.join("\n");
	return [
		"先判断这条需求，再给出执行计划。只输出一个 JSON 对象，不要解释，不要代码块：",
		"",
		'{"kind":"page|prototype|review|research","mode":"create|modify|inspect|research","stages":["business","brand","ux","ui","implement"],"skills":{"ui":["技能名"]},"reason":"一句话理由"}',
		"",
		`stages 只能取这些值，按需取子集：${STAGES.join(" / ")}`,
		"",
		"mode 必须输出 create / modify / inspect / research：创建新页面、接着已有页面修改、只读检查、资料研究。",
		...(continuationSource
			? [
					`当前已有页面和可编辑源码，已从本会话交付 ${continuationSource} 恢复；默认 mode=modify。只有本轮明确要求重新创建、推翻现有页面才选 create。`,
					"局部样式、文字、控件或交互修改，通常只需要 implement、review、refine；只有本轮需要重新决策布局或视觉方案才加入 ux/ui。不要因历史页面模块多而重跑全部专家，不重复询问已经确认或与本轮无关的事项。",
				]
			: []),
		"存在会话记忆时，只依据最后的本轮用户指令选择本轮模式，历史需求用来保留约束。完整新任务选择业务和品牌准备；局部修改只选择受影响的设计阶段及 implement、review、refine，不重复整页规划。只读检查不选择 implement 或 refine。",
		"各阶段在做什么：",
		"- business：业务模块、字段、计算口径和模拟数据准备（不确定口径标注待确认）",
		"- brand：核对品牌资料、可用素材、颜色字体与使用约束",
		"- discover：需求还缺关键信息，先澄清",
		"- ux：结构、信息架构、流程与状态",
		"- ui：视觉规格与设计令牌",
		"- implement：写页面代码",
		"- review / critique：复核与评审已有产出",
		"- refine：按检查结果返工",
		"",
		"只选本轮需要的阶段。已有结论不重做，缺少关键信息时选 discover。检查和研究任务只用 inspect 或 research。",
		"",
		"kind：要一个完整页面 → page；要可交互原型 → prototype；要检查已有页面 → review；要资料调研 → research。",
		"reason：说明凭什么这么判，一行，不要复述需求。",
		"skills：可选。只从下面的技能目录里选，键是阶段，值是技能名数组；不确定就省略。",
		catalog.length > 0 ? `技能目录：\n${catalog}` : "（本次没有可用技能）",
		"",
		`需求：${input}`,
	]
		.filter((line) => line.length > 0)
		.join("\n");
}

/** Invalid model output must never grant additional work. */
export function parseRoute(text: string): RoutePlan {
	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch (cause) {
		throw new RenderingError(
			"任务路由需要一个 JSON 对象，未启动后续专家。",
			"INVALID_ROUTE",
			{ cause },
		);
	}
	const result = routeSchema.safeParse(raw);
	if (!result.success) {
		const issue = result.error.issues[0];
		throw new RenderingError(
			`任务路由无效（${issue?.path.join(".") || "任务类型与模式"}），未启动后续专家。`,
			"INVALID_ROUTE",
			{ cause: result.error },
		);
	}
	return result.data;
}
