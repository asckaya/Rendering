import type { Skill } from "../../core/skills/skill-registry";

/** Optional agent stages: any subset of them can be asked for, from "only the structure" to a small fix. */
const STAGES = [
	"discover",
	"ux",
	"ui",
	"implement",
	"review",
	"critique",
	"refine",
] as const;
export type Stage = (typeof STAGES)[number];

/**
 * What the request actually needs. Internal plumbing (ledger, compose, checks, delivery) always
 * runs; this only decides which experts are called, so a query can touch one part of the flow.
 */
export interface RoutePlan {
	readonly kind: "page" | "prototype" | "review" | "research";
	readonly stages: readonly Stage[];
	/** Why this route, in one line, for the ledger. */
	readonly reason: string;
}

const KINDS = ["page", "prototype", "review", "research"] as const;

export function routePrompt(input: string, skills: readonly Skill[]): string {
	const names = skills.map((skill) => skill.meta.name).join(", ");
	return [
		"先判断这条需求，再给出执行计划。只输出一个 JSON 对象，不要解释，不要代码块：",
		"",
		'{"kind":"page|prototype|review|research","stages":["ux","ui","implement"],"reason":"一句话理由"}',
		"",
		`stages 只能取这些值，按需取子集：${STAGES.join(" / ")}`,
		"",
		"怎么选：",
		"- 新页面、没说结构：discover, ux, ui, implement, review, critique, refine",
		"- 只要结构或流程稿：ux",
		"- 结构已经定了，只要视觉与实现：ui, implement, refine",
		"- 只要代码、不用再设计：implement, refine",
		"- 只检查已有产出：review, critique",
		"- 小改动（改文案、改颜色、修一处）：implement, refine",
		"",
		"kind：要一个完整页面 → page；要可交互原型 → prototype；要检查已有页面 → review；要资料调研 → research。",
		"reason：说明凭什么这么判，一行，不要复述需求。",
		names.length > 0 ? `可参考技能：${names}` : "",
		"",
		`需求：${input}`,
	]
		.filter((line) => line.length > 0)
		.join("\n");
}

/**
 * Parse the router reply. Anything unreadable keeps every stage: skipping expert work is only safe
 * when the router actually said so, never by accident.
 */
export function parseRoute(text: string): RoutePlan {
	const object = text.match(/\{[\s\S]*\}/u)?.[0];
	let parsed: unknown;
	try {
		parsed = object === undefined ? undefined : JSON.parse(object);
	} catch {
		parsed = undefined;
	}

	const record =
		typeof parsed === "object" && parsed !== null
			? (parsed as Record<string, unknown>)
			: {};
	const kind = KINDS.find((value) => value === record.kind) ?? guessKind(text);
	const stages = readStages(record.stages);
	const reason =
		typeof record.reason === "string" && record.reason.trim().length > 0
			? record.reason.trim().slice(0, 200)
			: object === undefined
				? "路由输出无法解析，执行全部阶段"
				: "路由未说明理由";

	return { kind, stages: stages ?? [...STAGES], reason };
}

/** undefined means "could not tell": an unknown or empty list is not a request for nothing. */
function readStages(value: unknown): readonly Stage[] | undefined {
	if (!Array.isArray(value) || value.length === 0) return undefined;
	const picked = value.filter((entry): entry is Stage =>
		STAGES.includes(entry as Stage),
	);
	return picked.length === value.length && picked.length > 0
		? picked
		: undefined;
}

function guessKind(text: string): RoutePlan["kind"] {
	const match = text.toLowerCase().match(/page|prototype|review|research/u);
	return (match?.[0] as RoutePlan["kind"]) ?? "page";
}
