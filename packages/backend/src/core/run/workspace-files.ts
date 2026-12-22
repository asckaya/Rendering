import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isMissingPath } from "../../utils/errors.ts";

/**
 * Workspace file conventions.
 *
 * Experts do not pass messages through prompts but through files in the directory:
 * read `brief.md` for what to build, `design/spec.json` for what to follow,
 * `review/findings.json` for what is wrong. Writes go back to files too.
 *
 * Upside: short prompts, auditable state, and a run that can resume after a disconnect.
 */
export const FILES = {
	brief: "brief.md",
	design: "design/spec.json",
	findings: "review/findings.json",
	review: "review/review.md",
} as const;

export interface Brief {
	readonly input: string;
	readonly clarifications?: readonly string[];
	readonly target: string;
	readonly tokens: Readonly<Record<string, string>>;
	readonly rules: readonly string[];
	readonly delivery: readonly string[];
}

/** Preserve original request and every supplement without implicitly replacing earlier answers. */
export function renderRequirements(
	input: string,
	clarifications: readonly string[],
): string {
	return [
		"# 本轮累计需求",
		"后续回答默认追加；未再次提及不代表取消。仅用户明确要求替换或取消时调整对应项，其他需求继续有效。",
		"需求互相冲突时先确认，不能自行选最新一轮覆盖全部内容；专家建议不能覆盖用户确认。",
		`## 原始输入\n\n${input}`,
		...clarifications.map(
			(answer, index) => `## 第 ${index + 1} 轮补充\n\n${answer}`,
		),
	].join("\n\n");
}

/** Write the brief: request, goals, tokens and rules in one place that every later role reads. */
export async function writeBrief(
	workspace: string,
	brief: Brief,
): Promise<string> {
	const lines = [
		"# 任务说明",
		"",

		`交付目标：${brief.target}`,
		"",
		renderRequirements(brief.input, brief.clarifications ?? []),
		"",
		"## 设计 token",
		"",
		...Object.entries(brief.tokens).map(([key, value]) => `- ${key}: ${value}`),
		"",
		"## 规则",
		"",
		...brief.rules.map((rule) => `- ${rule}`),
		"",
		"## 交付要求",
		"",
		...brief.delivery.map((line) => `- ${line}`),
		"",
	].join("\n");

	await write(workspace, FILES.brief, lines);
	return FILES.brief;
}

/** Write the previous check findings for the repair pass to read. */
export async function writeFindings(
	workspace: string,
	findings: readonly {
		check: string;
		level: string;
		message: string;
		evidence?: string;
	}[],
	owners: Readonly<Record<string, readonly string[]>>,
): Promise<string> {
	await write(
		workspace,
		FILES.findings,
		`${JSON.stringify({ findings, owners }, null, 2)}\n`,
	);
	return FILES.findings;
}

export async function readIfExists(
	workspace: string,
	relative: string,
): Promise<string | undefined> {
	try {
		return await readFile(join(workspace, relative), "utf8");
	} catch (error) {
		if (!isMissingPath(error)) throw error;
		return undefined;
	}
}

async function write(
	workspace: string,
	relative: string,
	contents: string,
): Promise<void> {
	const path = join(workspace, relative);
	await mkdir(join(path, ".."), { recursive: true });
	await writeFile(path, contents, "utf8");
}
