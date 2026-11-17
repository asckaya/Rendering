import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "yaml";
import { z } from "zod";

/**
 * Skill-matching policy.
 *
 * The cap is a project decision, not a constant: `config/policies/skill-matching.yaml` sets it,
 * and the fallback only applies when nobody wrote the file.
 */
export const DEFAULT_MAX_PER_STAGE = 3;

export interface MatchingPolicy {
	readonly maxPerStage: number;
	/** Who decided it; recorded in `matching.md`. */
	readonly source: string;
}

const fileSchema = z
	.object({
		version: z.literal(1),
		source: z.string().min(1).max(300),
		maxPerStage: z.number().int().min(1).max(12).default(DEFAULT_MAX_PER_STAGE),
	})
	.strict();

export async function loadMatchingPolicy(
	dir: string,
	file = "skill-matching.yaml",
): Promise<MatchingPolicy | undefined> {
	const path = join(dir, file);
	let raw: string;
	try {
		raw = await readFile(path, "utf8");
	} catch (error) {
		if (isMissingPath(error)) return undefined;
		throw error;
	}

	const checked = fileSchema.safeParse(parse(raw));
	if (!checked.success) {
		const detail = checked.error.issues
			.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
			.join("; ");
		throw new Error(`技能匹配策略无效：${path} —— ${detail}`);
	}
	return { maxPerStage: checked.data.maxPerStage, source: checked.data.source };
}

function isMissingPath(error: unknown): boolean {
	return (
		typeof error === "object" &&
		error !== null &&
		"code" in error &&
		error.code === "ENOENT"
	);
}
