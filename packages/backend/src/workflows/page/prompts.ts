import type { Skill } from "../../core/skill-registry.ts";

export function classifyPrompt(
	input: string,
	skills: readonly Skill[],
): string {
	const names = skills.map((skill) => skill.meta.name).join(", ");
	return [
		"判断这条需求属于哪一类任务，只输出一个词：",
		"page（生成页面）/ prototype（原型）/ review（走查）/ research（调研）",
		names.length > 0 ? `（可参考技能：${names}）` : "",
		"",
		`需求：${input}`,
	]
		.filter((line) => line.length > 0)
		.join("\n");
}

/** Extract the task kind from model output. */
export function parseTaskKind(text: string): string {
	const match = text.toLowerCase().match(/page|prototype|review|research/u);
	return match?.[0] ?? "page";
}
