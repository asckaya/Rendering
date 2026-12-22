import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { isMissingPath } from "../../utils/errors.ts";
import type { Skill } from "./skill-registry.ts";

export const ontologyStages = [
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
const schema = z.object({
	version: z.string().min(1),
	source: z.string(),
	concepts: z.array(
		z.object({
			id: z.string(),
			label: z.string(),
			kind: z.enum([
				"brand",
				"domain",
				"entity",
				"task",
				"artifact",
				"quality",
			]),
			definition: z.string().min(1),
			properties: z.array(z.object({ name: z.string(), meaning: z.string() })),
			aliases: z.array(z.string().min(1)),
			parents: z.array(z.string()),
		}),
	),
	relations: z.array(
		z.object({
			from: z.string(),
			type: z.enum(["requires", "relatedTo"]),
			to: z.string(),
		}),
	),
	bindings: z.array(
		z.object({
			concept: z.string(),
			skill: z.string(),
			stages: z.array(z.enum(ontologyStages)),
			experts: z.array(z.string()),
			checks: z.array(z.string()),
			knowledge: z.array(z.string()),
		}),
	),
	dependencies: z.array(z.object({ skill: z.string(), dependsOn: z.string() })),
});
export type SkillOntology = z.infer<typeof schema>;

/** One concept-to-skill binding as stored in the ontology file. */
type OntologyBinding = SkillOntology["bindings"][number];

/** Concepts and stage bindings a request matched; `version` is "none" without an ontology file. */
export interface SkillOntologyMatch {
	readonly version: string;
	readonly concepts: readonly string[];
	readonly byStage: Readonly<Record<string, readonly string[]>>;
	readonly semanticConcepts: readonly string[];
	readonly unknownConcepts: readonly string[];
}

/** A skill that a set of changed concepts can affect, with the reasons it matched. */
export interface OntologyImpactEntry {
	readonly skill: string;
	readonly reasons: readonly string[];
	readonly bindings: readonly OntologyBinding[];
}
type Binding = SkillOntology["bindings"][number];
interface Node {
	next: Map<string, Node>;
	concepts: string[];
}
interface Index {
	trie: Node;
	concepts: Map<string, SkillOntology["concepts"][number]>;
	closure: Map<string, Set<string>>;
	bindings: Map<string, Binding[]>;
}
const indices = new WeakMap<SkillOntology, Index>();
const normalize = (text: string) => text.normalize("NFKC").toLowerCase();
function indexOntology(graph: SkillOntology): Index {
	const cached = indices.get(graph);
	if (cached) return cached;
	const concepts = new Map(graph.concepts.map((c) => [c.id, c]));
	if (concepts.size !== graph.concepts.length)
		throw new Error("本体概念 ID 重复");
	const trie: Node = { next: new Map(), concepts: [] };
	const bindings = new Map<string, Binding[]>();
	for (const c of graph.concepts) {
		for (const parent of c.parents)
			if (!concepts.has(parent)) throw new Error(`未知父概念：${parent}`);
		for (const alias of new Set([c.label, ...c.aliases])) {
			let node = trie;
			for (const char of normalize(alias)) {
				let child = node.next.get(char);
				if (!child) {
					child = { next: new Map(), concepts: [] };
					node.next.set(char, child);
				}
				node = child;
			}
			node.concepts.push(c.id);
		}
	}
	for (const r of graph.relations)
		if (!concepts.has(r.from) || !concepts.has(r.to))
			throw new Error("本体关系引用了未知概念");
	for (const b of graph.bindings) {
		if (!concepts.has(b.concept)) throw new Error(`未知绑定概念：${b.concept}`);
		let list = bindings.get(b.concept);
		if (!list) {
			list = [];
			bindings.set(b.concept, list);
		}
		list.push(b);
	}
	const closure = new Map<string, Set<string>>();
	const visiting = new Set<string>();
	function expand(id: string): Set<string> {
		const old = closure.get(id);
		if (old) return old;
		if (visiting.has(id)) throw new Error("本体概念或依赖关系形成循环");
		visiting.add(id);
		const result = new Set([id]);
		const parents = [
			...(concepts.get(id)?.parents ?? []),
			...graph.relations
				.filter((r) => r.from === id && r.type === "requires")
				.map((r) => r.to),
		];
		for (const p of parents)
			for (const ancestor of expand(p)) result.add(ancestor);
		visiting.delete(id);
		closure.set(id, result);
		return result;
	}
	for (const id of concepts.keys()) expand(id);
	const index = { trie, concepts, closure, bindings };
	indices.set(graph, index);
	return index;
}
export async function loadOntology(
	root: string,
	file: string,
): Promise<SkillOntology | undefined> {
	if (!file) return undefined;
	let text: string;
	try {
		text = await readFile(join(root, file), "utf8");
	} catch (error) {
		if (isMissingPath(error)) return;
		throw error;
	}
	const graph = schema.parse(parse(text));
	indexOntology(graph);
	return graph;
}
/** Skill-local concepts keep a saved enterprise derivative discoverable without editing a second file. */
export function bindSkillOntology(
	graph: SkillOntology | undefined,
	skills: readonly Skill[],
	publisher: string,
): SkillOntology | undefined {
	if (!graph) return;
	let bindings = [...graph.bindings];
	for (const skill of skills) {
		const meta = skill.meta.metadata;
		if (!publisher || meta?.publisher !== publisher || !meta.concepts) continue;
		const concepts = meta.concepts
			.split(",")
			.map((c) => c.trim())
			.filter(Boolean);
		const stages = z
			.array(z.enum(ontologyStages))
			.min(1)
			.parse((meta.stages ?? "").split(","));
		const inherited = bindings.filter(
			(b) => b.skill === skill.meta.name || b.skill === meta["derived-from"],
		);
		bindings = bindings.filter((b) => b.skill !== skill.meta.name);
		for (const concept of concepts)
			bindings.push({
				concept,
				skill: skill.meta.name,
				stages,
				experts: [...new Set(inherited.flatMap((b) => b.experts))],
				checks: [...new Set(inherited.flatMap((b) => b.checks))],
				knowledge: [...new Set(inherited.flatMap((b) => b.knowledge))],
			});
	}
	const dependencies = [...graph.dependencies];
	for (const skill of skills) {
		const parent = skill.meta.metadata?.["derived-from"];
		if (
			parent &&
			!dependencies.some(
				(d) => d.skill === skill.meta.name && d.dependsOn === parent,
			)
		)
			dependencies.push({ skill: skill.meta.name, dependsOn: parent });
	}
	const result = { ...graph, bindings, dependencies };
	indexOntology(result);
	return result;
}
export function ontologyPrompt(graph: SkillOntology | undefined): string {
	if (!graph) return "";
	return [
		"本体语义概念表：根据概念定义理解本轮用户意图，不要求出现名称或别名；例如‘各部门今年可用的资金和已经花掉的钱对比’属于 finance.budget。",
		"在更新计划中填写 concepts 数组，只填与本次更新相关的标准概念 ID；从下列定义选择，无法确定时澄清。沿概念绑定选择需要修改的最少技能。父概念及 requires 关系由程序展开，relatedTo 不扩大更新范围。此本体仅用于技能更新分析，不参与普通页面任务路由。",
		...graph.concepts.map(
			(c) =>
				`${c.id}｜${c.label}：${c.definition}；${c.properties.map((p) => `${p.name}=${p.meaning}`).join("；")}`,
		),
	].join("\n");
}
export function matchOntology(
	graph: SkillOntology | undefined,
	input: string,
	includeBrand: boolean,
	semanticConcepts: readonly string[] = [],
): SkillOntologyMatch {
	const byStage: Record<string, string[]> = {};
	if (!graph)
		return {
			version: "none",
			concepts: [],
			byStage,
			semanticConcepts: [],
			unknownConcepts: [],
		};
	const index = indexOntology(graph);
	const text = normalize(input.split("# 本轮用户指令").at(-1) ?? input);
	const found = new Set<string>();
	for (let start = 0; start < text.length; start++) {
		let node: Node | undefined = index.trie;
		for (let end = start; end < text.length; end++) {
			node = node.next.get(text[end] ?? "");
			if (!node) break;
			const prefix = text.slice(Math.max(0, start - 2), start);
			if (!["不是", "不做", "无需"].includes(prefix))
				for (const id of node.concepts) found.add(id);
		}
	}
	const semantic = semanticConcepts.filter((id) => index.concepts.has(id));
	const unknownConcepts = semanticConcepts.filter(
		(id) => !index.concepts.has(id),
	);
	for (const id of semantic) found.add(id);
	const brand = graph.concepts.find((concept) =>
		concept.id.startsWith("brand."),
	)?.id;
	const enabled = includeBrand || (brand ? found.has(brand) : false);
	if (brand && enabled) found.add(brand);
	const concepts = new Set<string>();
	for (const id of found)
		for (const c of index.closure.get(id) ?? []) concepts.add(c);
	if (enabled)
		for (const id of concepts)
			for (const b of index.bindings.get(id) ?? [])
				for (const stage of b.stages) {
					byStage[stage] ??= [];
					if (!byStage[stage].includes(b.skill)) byStage[stage].push(b.skill);
				}
	return {
		version: graph.version,
		concepts: [...concepts],
		byStage,
		semanticConcepts: semantic,
		unknownConcepts,
	};
}
export function ontologyImpact(
	graph: SkillOntology | undefined,
	changes: readonly string[],
): OntologyImpactEntry[] {
	if (!graph) return [];
	const index = indexOntology(graph);
	const signals = new Set(
		changes.flatMap((c) => [
			c,
			c.replace(/^check\./u, ""),
			c.split("/").at(-1) ?? c,
		]),
	);
	for (const c of [...signals])
		for (const ancestor of index.closure.get(c) ?? []) signals.add(ancestor);
	const selected = new Map<string, string[]>();
	for (const b of graph.bindings) {
		const hits = [...signals].filter(
			(c) =>
				c === b.skill ||
				c === b.concept ||
				b.checks.includes(c) ||
				b.knowledge.includes(c),
		);
		if (hits.length)
			selected.set(b.skill, [
				...new Set([...(selected.get(b.skill) ?? []), ...hits]),
			]);
	}
	let changed = true;
	while (changed) {
		changed = false;
		for (const edge of graph.dependencies)
			if (selected.has(edge.dependsOn) && !selected.has(edge.skill)) {
				selected.set(edge.skill, [`依赖 ${edge.dependsOn}`]);
				changed = true;
			}
	}
	return [...selected].map(([skill, reasons]) => ({
		skill,
		reasons,
		bindings: graph.bindings.filter((b) => b.skill === skill),
	}));
}

/** Only explicit semantic selections and their declared parents/requirements authorize an edit. */
export function skillUpdateConcepts(
	graph: SkillOntology | undefined,
	concepts: readonly string[],
) {
	if (!graph) return [];
	const index = indexOntology(graph);
	return [
		...new Set(concepts.flatMap((id) => [...(index.closure.get(id) ?? [])])),
	];
}
export function skillUpdateCandidates(
	graph: SkillOntology | undefined,
	concepts: readonly string[],
) {
	if (!graph) return [];
	const expanded = new Set(skillUpdateConcepts(graph, concepts));
	return [
		...new Set(
			graph.bindings.filter((b) => expanded.has(b.concept)).map((b) => b.skill),
		),
	];
}

/** Dependents are retest targets, never implicitly promoted to editable targets. */
export function skillUpdateImpact(
	graph: SkillOntology | undefined,
	selected: readonly string[],
) {
	const paths = new Map(selected.map((skill) => [skill, [skill]]));
	let changed = true;
	while (changed) {
		changed = false;
		for (const edge of graph?.dependencies ?? []) {
			const path = paths.get(edge.dependsOn);
			if (path && !paths.has(edge.skill)) {
				paths.set(edge.skill, [edge.skill, ...path]);
				changed = true;
			}
		}
	}
	return [...paths].map(([skill, path]) => {
		const bindings = graph?.bindings.filter((b) => b.skill === skill) ?? [];
		return {
			skill,
			direct: selected.includes(skill),
			path,
			concepts: [...new Set(bindings.map((b) => b.concept))],
			checks: [...new Set(bindings.flatMap((b) => b.checks))],
			experts: [...new Set(bindings.flatMap((b) => b.experts))],
		};
	});
}
