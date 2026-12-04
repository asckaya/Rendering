import { readdir, readFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { parse as parseYaml } from "yaml";
import { type SkillMeta, skillMetaSchema } from "./skill-schema.ts";

export interface Skill {
	readonly meta: SkillMeta;
	readonly dir: string;
	readonly body: string;
}

export type SkillIndex = ReadonlyMap<string, Skill>;

/** Scope declared by a skill, e.g. `design-systems: eastern`. Empty means every design system. */
export function skillDesignSystems(skill: Skill): readonly string[] {
	const scope = skill.meta.metadata?.["design-systems"];
	if (scope === undefined) return [];
	return scope
		.split(",")
		.map((id) => id.trim())
		.filter((id) => id.length > 0);
}

/** A scoped skill is invisible when no design system is selected or another one is active. */
export function skillAppliesTo(
	skill: Skill,
	designSystem: string | undefined,
): boolean {
	const scope = skillDesignSystems(skill);
	return (
		scope.length === 0 ||
		(designSystem !== undefined && scope.includes(designSystem))
	);
}

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/u;

/** Parse one SKILL.md. Invalid metadata throws: a broken skill must not quietly enter orchestration. */
export function parseSkill(source: string, dir: string): Skill {
	const match = FRONTMATTER.exec(source);
	if (!match) throw new Error(`缺少 frontmatter：${dir}`);

	const [, raw = "", body = ""] = match;
	const parsed = skillMetaSchema.safeParse(parseYaml(raw));
	if (!parsed.success) {
		const detail = parsed.error.issues
			.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
			.join("; ");
		throw new Error(`技能元信息无效：${dir} —— ${detail}`);
	}

	return { meta: parsed.data, dir, body: body.trim() };
}

/** Recursively discover SKILL.md files, sorted by path for stable results. */
async function findSkillFiles(root: string): Promise<readonly string[]> {
	const entries = await readdir(root, { recursive: true, withFileTypes: true });
	return entries
		.filter((entry) => entry.isFile() && entry.name === "SKILL.md")
		.map((entry) => join(entry.parentPath, entry.name))
		.sort();
}

export async function loadSkills(root: string): Promise<readonly Skill[]> {
	const files = await findSkillFiles(root).catch((error: unknown) => {
		if (isMissingPath(error)) return [];
		throw error;
	});

	const skills = await Promise.all(
		files.map(async (file) =>
			parseSkill(await readFile(file, "utf8"), dirname(file)),
		),
	);
	return skills;
}

/**
 * Multi-root loading: project-owned skills plus the standard locations (`.agents/skills`, where the `skills` CLI installs).
 * On a name clash the earlier root wins, so project skills are never shadowed externally.
 */
export async function loadSkillRoots(
	roots: readonly string[],
): Promise<readonly Skill[]> {
	const groups = await Promise.all(roots.map(loadSkills));
	const seen = new Set<string>();
	const merged: Skill[] = [];

	for (const skill of groups.flat()) {
		if (seen.has(skill.meta.name)) continue;
		seen.add(skill.meta.name);
		merged.push(skill);
	}

	return merged;
}

function isMissingPath(error: unknown): boolean {
	return (
		typeof error === "object" &&
		error !== null &&
		"code" in error &&
		error.code === "ENOENT"
	);
}

export function indexSkills(skills: readonly Skill[]): SkillIndex {
	return new Map(skills.map((skill) => [skill.meta.name, skill]));
}

/**
 * Emit only name plus one-line description: the first layer of progressive disclosure,
 * always in context, with the body loaded on demand.
 */
export function describeSkills(skills: readonly Skill[]): string {
	return skills
		.map((skill) => {
			const extra =
				basename(skill.dir) === skill.meta.name
					? ""
					: `（目录 ${basename(skill.dir)}）`;
			return `- ${skill.meta.name}${extra}：${skill.meta.description}`;
		})
		.join("\n");
}
