import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { loadWorkflowSpecs } from "../core/run/workflow-spec.ts";
import {
	loadContractRelease,
	releasePointerSchema,
} from "../core/skills/contract-release.ts";
import {
	assessBinding,
	type ContractRegistry,
	contractFingerprint,
	contractRegistrySchema,
	validateContractRegistry,
} from "../core/skills/skill-contracts.ts";
import {
	bindSkillOntology,
	loadOntology,
} from "../core/skills/skill-ontology.ts";
import { packageFiles, packageHash } from "../core/skills/skill-package.ts";
import type { Rendering } from "./rendering-service.ts";
import { SkillEvolutionError } from "./skill-evolution-service.ts";

const planSchema = z.object({
	id: z.string().uuid(),
	createdAt: z.string(),
	baseRevision: z.string(),
	contextRevision: z.string(),
	candidate: contractRegistrySchema,
	requestText: z.string().max(20000).optional(),
});
type Plan = z.infer<typeof planSchema>;
export type ContractChangeReport = Awaited<
	ReturnType<ReturnType<typeof createSkillContractService>["evaluate"]>
>;

export function createSkillContractService(rendering: Rendering) {
	const root = rendering.configuration().rootDir;
	const folder = join(root, ".rendering/contract-plans");
	let applying = false;
	async function context() {
		const registry = await loadContractRelease(root);
		if (!registry)
			throw new SkillEvolutionError(
				"尚未配置规范契约，需先提供 config/ontology/contracts.yaml",
			);
		const ontology = bindSkillOntology(
			await loadOntology(join(root, "config/ontology")),
			rendering.skills,
		);
		if (!ontology)
			throw new SkillEvolutionError("缺少业务本体，无法评估变更影响");
		const workflows = await loadWorkflowSpecs(
			rendering.configuration().workflowDir,
		);
		const hashes = Object.fromEntries(
			await Promise.all(
				rendering.skills.map(async (skill) => {
					const runtimeHash = packageHash(await packageFiles(skill.dir));
					const sourceHash =
						skill.meta.metadata?.publisher === "rendering-ceair"
							? packageHash(
									await packageFiles(
										join(root, "config/skills", skill.meta.name),
									),
								)
							: runtimeHash;
					if (runtimeHash !== sourceHash)
						throw new SkillEvolutionError(
							`技能文件已修改但目录尚未刷新，请先重新加载技能：${skill.meta.name}`,
							409,
						);
					return [skill.meta.name, sourceHash] as const;
				}),
			),
		);
		return {
			registry,
			ontology,
			workflows,
			hashes,
			revision: contractFingerprint(registry),
			contextRevision: contractFingerprint({
				ontology,
				workflows,
				hashes,
				experts: rendering.configuration().experts,
			}),
		};
	}
	function references(
		graph: ContractRegistry,
		ctx: Awaited<ReturnType<typeof context>>,
	) {
		for (const c of graph.contracts)
			if (!ctx.ontology.concepts.some((node) => node.id === c.concept))
				throw new SkillEvolutionError(`契约引用未知本体概念：${c.concept}`);
		for (const b of graph.bindings)
			if (!(b.skill in ctx.hashes))
				throw new SkillEvolutionError(`契约引用未知技能：${b.skill}`);
	}
	function projection(graph: ContractRegistry, skill: string) {
		const bindings = graph.bindings.filter((b) => b.skill === skill);
		return {
			bindings,
			constraintRules: graph.constraintRules?.filter((r) =>
				graph.contracts.some(
					(c) =>
						bindings.some(
							(b) => b.contract === c.id && b.version === c.version,
						) && c.constraints.includes(r.id),
				),
			),
			contracts: graph.contracts.filter((c) =>
				bindings.some((b) => b.contract === c.id && b.version === c.version),
			),
			implementations: graph.implementations.filter((p) =>
				bindings.some((b) => b.implementation === p.id),
			),
			adapters: graph.adapters.filter((a) =>
				bindings.some((b) => b.adapter === a.id),
			),
		};
	}
	function report(plan: Plan, ctx: Awaited<ReturnType<typeof context>>) {
		const candidate = validateContractRegistry(plan.candidate);
		references(candidate, ctx);
		const assessments = candidate.bindings.map((b) =>
			assessBinding(candidate, b),
		);
		const blockers: string[] = [];
		for (const c of candidate.contracts) {
			const old = ctx.registry.contracts.find(
				(x) => x.id === c.id && x.version === c.version,
			);
			if (
				old &&
				contractFingerprint({
					contract: old,
					rules: ctx.registry.constraintRules?.filter((r) =>
						old.constraints.includes(r.id),
					),
				}) !==
					contractFingerprint({
						contract: c,
						rules: candidate.constraintRules?.filter((r) =>
							c.constraints.includes(r.id),
						),
					})
			)
				blockers.push(`契约 ${c.id}@${c.version} 内容已改变，必须递增版本`);
		}
		for (const type of ["implementations", "adapters"] as const)
			for (const item of candidate[type]) {
				const old = ctx.registry[type].find((x) => x.id === item.id);
				if (
					old?.version === item.version &&
					contractFingerprint(old) !== contractFingerprint(item)
				)
					blockers.push(`${item.id} 内容已改变，必须递增版本`);
			}
		for (const old of ctx.registry.bindings) {
			const next = candidate.bindings.find(
				(b) => b.skill === old.skill && b.contract === old.contract,
			);
			if (!next)
				blockers.push(
					`不能通过删除绑定绕过检查：${old.skill} / ${old.contract}`,
				);
			else if (
				next.version !== old.version &&
				next.reviewedSkillHash !== ctx.hashes[next.skill]
			)
				blockers.push(
					`契约要求已升级，需审阅技能包并绑定当前指纹：${next.skill}`,
				);
		}
		for (const a of assessments)
			if (a.status === "unknown" || a.status === "incompatible")
				blockers.push(`${a.skill} / ${a.contract}：${a.reasons.join("；")}`);
		const paths = new Map<string, string[]>();
		const names = new Set(
			[...ctx.registry.bindings, ...candidate.bindings].map((b) => b.skill),
		);
		for (const skill of names)
			if (
				contractFingerprint(projection(ctx.registry, skill)) !==
				contractFingerprint(projection(candidate, skill))
			)
				paths.set(skill, [skill]);
		let changed = true;
		const dependencies = [
			...ctx.ontology.dependencies,
			...rendering.skills.flatMap((skill) => {
				const parent = skill.meta.metadata?.["derived-from"];
				return parent ? [{ skill: skill.meta.name, dependsOn: parent }] : [];
			}),
		];
		while (changed) {
			changed = false;
			for (const edge of dependencies) {
				const path = paths.get(edge.dependsOn);
				if (path && !paths.has(edge.skill)) {
					paths.set(edge.skill, [edge.skill, ...path]);
					changed = true;
				}
			}
		}
		const affected = [...paths].map(([skill, path]) => {
			const direct = path.length === 1;
			const results = assessments.filter((a) => a.skill === skill);
			const bindings = ctx.ontology.bindings.filter((b) => b.skill === skill);
			const configuredExperts = rendering.configuration().experts;
			const experts = [
				...new Set(
					[
						...bindings.flatMap((b) => b.experts),
						...ctx.workflows.flatMap((w) =>
							w.steps
								.filter(
									(s) =>
										s.enabled &&
										bindings.some((b) =>
											b.stages.some((stage) => stage === s.id),
										),
								)
								.flatMap((s) => (s.role ? [s.role] : [])),
						),
						...rendering
							.configuration()
							.experts.filter((e) => e.skills.includes(skill))
							.map((e) => e.id),
					].filter((id) =>
						configuredExperts.some((expert) => expert.id === id),
					),
				),
			];
			return {
				skill,
				path,
				direct,
				action: !direct
					? ("retest" as const)
					: blockers.some((b) => b.includes(skill))
						? ("review" as const)
						: results.some((a) => a.status === "adaptable")
							? ("adapt" as const)
							: ("retain" as const),
				experts,
				workflows: ctx.workflows
					.filter((w) =>
						w.steps.some(
							(s) =>
								s.enabled &&
								((s.role && experts.includes(s.role)) ||
									s.skills?.includes(skill) ||
									bindings.some((b) =>
										b.stages.some((stage) => stage === s.id),
									)),
						),
					)
					.map((w) => w.id),
			};
		});
		return {
			id: plan.id,
			createdAt: plan.createdAt,
			baseRevision: plan.baseRevision,
			revision: contractFingerprint(candidate),
			contextRevision: plan.contextRevision,
			canActivate: blockers.length === 0,
			blockers,
			affected,
			assessments,
			validationScope: "schema-and-fixtures" as const,
		};
	}
	async function readPlan(id: string): Promise<Plan> {
		try {
			return planSchema.parse(
				JSON.parse(await readFile(join(folder, `${id}.json`), "utf8")),
			);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ENOENT")
				throw new SkillEvolutionError("变更评估不存在", 404);
			throw error;
		}
	}
	return {
		async catalog() {
			const ctx = await context();
			references(ctx.registry, ctx);
			return {
				registry: ctx.registry,
				revision: ctx.revision,
				contextRevision: ctx.contextRevision,
				skillHashes: ctx.hashes,
				assessments: ctx.registry.bindings.map((b) =>
					assessBinding(ctx.registry, b),
				),
			};
		},
		async evaluate(input: unknown) {
			const {
				candidate: raw,
				expectedRevision,
				expectedContextRevision,
				requestText,
			} = z
				.object({
					candidate: contractRegistrySchema,
					expectedRevision: z.string().optional(),
					expectedContextRevision: z.string().optional(),
					requestText: z.string().max(20000).optional(),
				})
				.strict()
				.parse(input);
			let candidate: ContractRegistry;
			try {
				candidate = validateContractRegistry(raw);
			} catch (error) {
				throw new SkillEvolutionError(
					error instanceof Error ? error.message : String(error),
				);
			}
			const ctx = await context();
			if (
				(expectedRevision !== undefined && expectedRevision !== ctx.revision) ||
				(expectedContextRevision !== undefined &&
					expectedContextRevision !== ctx.contextRevision)
			)
				throw new SkillEvolutionError(
					"分析期间规范或技能已变化，请按原要求重新生成",
					409,
				);
			const plan = {
				id: randomUUID(),
				createdAt: new Date().toISOString(),
				baseRevision: ctx.revision,
				contextRevision: ctx.contextRevision,
				candidate,
				...(requestText === undefined ? {} : { requestText }),
			};
			const result = report(plan, ctx);
			await mkdir(folder, { recursive: true });
			await writeFile(
				join(folder, `${plan.id}.json`),
				`${JSON.stringify(plan, null, 2)}\n`,
				{ flag: "wx" },
			);
			return result;
		},
		async activate(input: unknown) {
			const { id, revision } = z
				.object({
					id: z.string().uuid(),
					revision: z.string().regex(/^[a-f0-9]{64}$/u),
				})
				.strict()
				.parse(input);
			if (applying)
				throw new SkillEvolutionError("另一份契约正在生效，请稍后重试", 409);
			applying = true;
			const lockPath = join(root, ".rendering/contract-update.lock");
			let lock: Awaited<ReturnType<typeof open>> | undefined;
			try {
				await mkdir(join(root, ".rendering"), { recursive: true });
				try {
					lock = await open(lockPath, "wx");
				} catch (error) {
					if ((error as NodeJS.ErrnoException).code === "EEXIST")
						throw new SkillEvolutionError(
							"契约更新已被锁定；如进程曾中断，请先核查锁文件再恢复",
							409,
						);
					throw error;
				}
				await lock.writeFile(
					JSON.stringify({
						pid: process.pid,
						id,
						createdAt: new Date().toISOString(),
					}),
				);
				const plan = await readPlan(id);
				const ctx = await context();
				const next = contractFingerprint(plan.candidate);
				if (next !== revision)
					throw new SkillEvolutionError(
						"变更包与已审阅内容不一致，请重新评估",
						409,
					);
				let active: z.infer<typeof releasePointerSchema> | undefined;
				try {
					active = releasePointerSchema.parse(
						JSON.parse(
							await readFile(
								join(root, ".rendering/contract-current.json"),
								"utf8",
							),
						),
					);
				} catch (error) {
					if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
				}
				if (active?.planId === id && active.revision === next)
					return { id, revision: next, alreadyActive: true };
				if (
					ctx.revision !== plan.baseRevision ||
					ctx.contextRevision !== plan.contextRevision
				)
					throw new SkillEvolutionError(
						"评估后规范、技能或本体已变化，请重新评估",
						409,
					);
				const result = report(plan, ctx);
				if (!result.canActivate)
					throw new SkillEvolutionError(
						`变更未通过验证：${result.blockers.join("；")}`,
						422,
					);
				const releases = join(root, ".rendering/contract-releases");
				await mkdir(releases, { recursive: true });
				const destination = join(releases, `${next}.json`);
				try {
					await writeFile(
						destination,
						`${JSON.stringify(plan.candidate, null, 2)}\n`,
						{ flag: "wx" },
					);
				} catch (error) {
					if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
					if (
						contractFingerprint(
							JSON.parse(await readFile(destination, "utf8")),
						) !== next
					)
						throw new Error("已有契约快照损坏");
				}
				// Audit is durable before the only commit point; a failed pointer write leaves the previous registry active.
				await writeFile(
					join(folder, `${id}.validation.json`),
					JSON.stringify({
						validatedAt: new Date().toISOString(),
						report: result,
					}),
				);
				const temporary = join(
					root,
					".rendering",
					`contract-pointer-${randomUUID()}.tmp`,
				);
				try {
					await writeFile(
						temporary,
						JSON.stringify({ revision: next, planId: id }),
						{ flag: "wx" },
					);
					const latest = await context();
					if (
						latest.revision !== ctx.revision ||
						latest.contextRevision !== ctx.contextRevision
					)
						throw new SkillEvolutionError(
							"生效前检测到并发修改，请重新评估",
							409,
						);
					await rename(
						temporary,
						join(root, ".rendering/contract-current.json"),
					);
				} finally {
					await rm(temporary, { force: true });
				}
				return { id, revision: next, alreadyActive: false };
			} finally {
				try {
					if (lock) {
						await lock.close();
						await rm(lockPath);
					}
				} finally {
					applying = false;
				}
			}
		},
	};
}
