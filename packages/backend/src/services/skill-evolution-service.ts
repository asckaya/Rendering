import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { stringify } from "yaml";
import { z } from "zod";
import { statePaths } from "../core/run/state-paths.ts";
import {
	bindSkillOntology,
	loadOntology,
	matchOntology,
	ontologyImpact,
	ontologyStages,
} from "../core/skills/skill-ontology.ts";
import {
	packageFiles,
	packageHash,
	savePackage,
} from "../core/skills/skill-package.ts";
import { parseSkill } from "../core/skills/skill-registry.ts";
import { isMissingPath } from "../utils/errors.ts";
import type { Rendering } from "./rendering-service.ts";
import type { SkillEvolutionService } from "./skill-evolution-types.ts";

const name = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u);
const saveSchema = z.object({
	name,
	sourceName: z.string().min(1),
	description: z.string().trim().min(1).max(1024),
	body: z
		.string()
		.trim()
		.min(1)
		.max(512 * 1024),
	expectedHash: z.string().regex(/^[a-f0-9]{64}$/u),
	concepts: z.array(z.string()).min(1),
	stages: z.array(z.enum(ontologyStages)).min(1),
});
export class SkillEvolutionError extends Error {
	readonly status: number;
	constructor(message: string, status = 400) {
		super(message);
		this.name = "SkillEvolutionError";
		this.status = status;
	}
}
export function createSkillEvolutionService(
	rendering: Rendering,
): SkillEvolutionService {
	const root = rendering.configuration().rootDir;
	const ontology = async () => {
		const policy = rendering.configuration().skillPolicy;
		return bindSkillOntology(
			await loadOntology(join(root, "config/ontology"), policy.ontologyFile),
			rendering.skills,
			policy.publisher,
		);
	};
	async function productSkill(skillName: string) {
		try {
			return parseSkill(
				await readFile(
					join(root, "config/skills", skillName, "SKILL.md"),
					"utf8",
				),
				join(root, "config/skills", skillName),
			);
		} catch (error) {
			if (isMissingPath(error)) return;
			throw error;
		}
	}
	return {
		async catalog() {
			const graph = await ontology();
			return {
				ontology: graph,
				skills: await Promise.all(
					rendering.skills.map(async (skill) => ({
						name: skill.meta.name,
						description: skill.meta.description,
						version: skill.meta.metadata?.version ?? "未标记",
						editable:
							(await productSkill(skill.meta.name))?.meta.metadata
								?.publisher === rendering.configuration().skillPolicy.publisher,
						body: skill.body,
						hash: packageHash(await packageFiles(skill.dir)),
						bindings:
							graph?.bindings.filter((b) => b.skill === skill.meta.name) ?? [],
					})),
				),
			};
		},
		async impact(input: unknown) {
			const { changes } = z
				.object({ changes: z.array(z.string().min(1)).min(1) })
				.parse(input);
			return { impact: ontologyImpact(await ontology(), changes) };
		},
		async match(input: unknown) {
			const { text } = z
				.object({ text: z.string().trim().min(1).max(20000) })
				.parse(input);
			return matchOntology(await ontology(), text, true);
		},
		async save(input: unknown) {
			const req = saveSchema.parse(input);
			const policy = rendering.configuration().skillPolicy;
			const graph = await ontology();
			if (
				!graph ||
				req.concepts.some((id) => !graph.concepts.some((c) => c.id === id))
			)
				throw new SkillEvolutionError("请选择本体中已定义的概念");
			const source = rendering.skills.find(
				(s) => s.meta.name === req.sourceName,
			);
			if (!source) throw new SkillEvolutionError("来源技能不存在", 404);
			const files = await packageFiles(source.dir);
			if (packageHash(files) !== req.expectedHash)
				throw new SkillEvolutionError(
					"来源技能已变更，请重新加载；编辑内容不会被覆盖",
					409,
				);
			const existing = await productSkill(req.name);
			const updating = req.name === req.sourceName;
			if (updating && existing?.meta.metadata?.publisher !== policy.publisher)
				throw new SkillEvolutionError(
					`仅能直接修改项目发布的技能；其他技能请另存为${policy.namespace ? ` ${policy.namespace}- 开头的` : "新"}名称`,
					403,
				);
			if (
				!updating &&
				policy.namespace &&
				!req.name.startsWith(`${policy.namespace}-`)
			)
				throw new SkillEvolutionError(
					`新技能名称需以 ${policy.namespace}- 开头`,
				);
			if (
				!updating &&
				(existing || rendering.skills.some((s) => s.meta.name === req.name))
			)
				throw new SkillEvolutionError("该专属技能名已存在", 409);
			const dir = join(root, "config/skills", req.name);
			const before = existing
				? await readFile(join(dir, "SKILL.md"))
				: undefined;
			if (updating && packageHash(await packageFiles(dir)) !== req.expectedHash)
				throw new SkillEvolutionError(
					"产品技能文件已被其他人修改，请重新加载",
					409,
				);
			const version = updating
				? (source.meta.metadata?.version ?? "1.0.0")
				: "1.0.0";
			const parts = version.split(".").map(Number);
			const nextVersion =
				updating && parts.length === 3 && parts.every(Number.isFinite)
					? `${parts[0]}.${parts[1]}.${(parts[2] ?? 0) + 1}`
					: "1.0.0";
			const metadata = {
				...source.meta.metadata,
				publisher: policy.publisher,
				version: nextVersion,
				concepts: [...new Set(req.concepts)].join(","),
				stages: [...new Set(req.stages)].join(","),
				...(!updating ? { "derived-from": source.meta.name } : {}),
			};
			const raw = `---\n${stringify({ ...source.meta, name: req.name, description: req.description, metadata })}---\n\n${req.body}\n`;
			parseSkill(raw, dir);
			files.set("SKILL.md", Buffer.from(raw));
			const parent = join(root, "config/skills");
			await mkdir(parent, { recursive: true });
			const temp = join(statePaths(root).root, `skill-save-${randomUUID()}`);
			if (updating) {
				const path = join(dir, `.SKILL-${randomUUID()}.tmp`);
				try {
					await writeFile(path, raw, { flag: "wx" });
					await rename(path, join(dir, "SKILL.md"));
				} finally {
					await rm(path, { force: true });
				}
			} else {
				try {
					await savePackage(temp, files);
					await rename(temp, dir);
				} finally {
					await rm(temp, { recursive: true, force: true });
				}
			}
			try {
				await rendering.configure(rendering.configuration());
			} catch (error) {
				if (before) {
					const restore = join(dir, `.restore-${randomUUID()}.tmp`);
					await writeFile(restore, before);
					await rename(restore, join(dir, "SKILL.md"));
				} else await rm(dir, { recursive: true, force: true });
				throw error;
			}
			return {
				name: req.name,
				version: nextVersion,
				hash: packageHash(files),
				path: `config/skills/${req.name}/SKILL.md`,
				concepts: req.concepts,
				stages: req.stages,
			};
		},
	};
}
