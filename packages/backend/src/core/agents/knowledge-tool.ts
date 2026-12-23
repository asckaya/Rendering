import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { z } from "zod";
import {
	KNOWLEDGE_KINDS,
	type KnowledgeKind,
	type KnowledgeQuery,
	type KnowledgeSearchHit,
} from "../knowledge/types.ts";

const kindLabels: Readonly<Record<KnowledgeKind, string>> = {
	clause: "条款",
	component: "组件",
	example: "样例",
	general: "资料",
};

const parameters = {
	type: "object",
	properties: {
		query: {
			type: "string",
			minLength: 1,
			maxLength: 200,
			description:
				"关键词、具体问题或条目编号，例如「大字版字号」「异常列表」「A12」",
		},
		kind: {
			type: "string",
			enum: [...KNOWLEDGE_KINDS],
			description: "可选：只检索条款、组件、样例或一般资料",
		},
		limit: {
			type: "integer",
			minimum: 1,
			maximum: 10,
			description: "最多返回几条，默认 3 条",
		},
	},
	required: ["query"],
	additionalProperties: false,
};

const inputSchema = z.object({
	query: z.string().trim().min(1).max(200),
	kind: z.enum(KNOWLEDGE_KINDS).optional(),
	limit: z.number().int().min(1).max(10).optional(),
});

/**
 * The retrieval tool of the design knowledge base. The harness already bound the run's project
 * and frozen knowledge versions into `query`, so the model only chooses what to look up.
 */
export function createKnowledgeTool(query: KnowledgeQuery): ToolDefinition {
	return {
		name: "knowledge_search",
		label: "检索设计知识库",
		description:
			"检索已发布的设计规范条款、组件说明和页面样例。返回条目编号、版本、来源和正文。遇到字号、间距、组件规则、验收要求等设计依据问题时先调用；每次查一个具体问题，可多次调用。引用时写清条目编号与版本，例如「A12 v1.0」。",
		promptSnippet:
			"knowledge_search — 检索设计知识库中已发布的规范条款、组件和样例，引用时标注条目编号与版本",
		promptGuidelines: [
			"涉及东航设计规范、字号、间距、组件用法、验收标准或历史页面样例时，先用 knowledge_search 查证，不要凭印象编造条款或数值。",
			"同一个问题可换关键词或按条目编号补查；检索不到或条款冲突时说明缺口并向设计师确认，不要把推断当成已批准规范。",
			"交付或回答中引用知识库内容时使用返回的编号与版本（如 A12 v1.0），只引用实际检索到的条目。",
		],
		parameters,
		async execute(_toolCallId, rawInput) {
			const parsed = inputSchema.safeParse(rawInput);
			if (!parsed.success)
				throw new Error(
					`knowledge_search 参数不正确：${parsed.error.issues[0]?.message ?? "invalid input"}`,
				);
			const result = await query.search({
				query: parsed.data.query,
				...(parsed.data.kind === undefined ? {} : { kind: parsed.data.kind }),
				...(parsed.data.limit === undefined
					? {}
					: { limit: parsed.data.limit }),
			});
			if (result.hits.length === 0)
				return {
					content: [
						{
							type: "text" as const,
							text: `知识库未检索到与「${parsed.data.query}」相关的已发布条目。不要编造条款；可换关键词、按条目编号查询，或向设计师确认缺少的依据。`,
						},
					],
					details: { query: result.query, hits: [] },
				};
			const text = [
				`知识库检索结果（关键词：${result.query}，共 ${result.hits.length} 条）：`,
				...result.hits.map((hit, index) => formatHit(hit, index)),
				"引用时请使用条目编号与版本，例如「A12 v1.0」。",
			].join("\n\n");
			return {
				content: [{ type: "text" as const, text }],
				details: { query: result.query, hits: result.hits },
			};
		},
	};
}

function formatHit(hit: KnowledgeSearchHit, index: number): string {
	const page = hit.sourcePage === undefined ? "" : `，第 ${hit.sourcePage} 页`;
	const content =
		hit.content.length > 1600 ? `${hit.content.slice(0, 1600)}…` : hit.content;
	return `${index + 1}. ${hit.code} · v${hit.version} · ${hit.title}（${kindLabels[hit.kind]}，来源：${hit.sourceTitle}${page}）\n${content}`;
}
