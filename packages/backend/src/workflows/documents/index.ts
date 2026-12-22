import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { z } from "zod";
import {
	type Deck,
	deckSchema,
	outlineFromDocx,
	outlineFromMarkdown,
	renderOutlineMarkdown,
} from "../../core/documents/outline.ts";
import {
	buildPptx,
	loadPptTemplate,
	type PptTemplate,
} from "../../core/documents/pptx.ts";
import type { Artifact } from "../../core/run/artifacts.ts";
import type { Finding } from "../../core/run/checks.ts";
import { ExternalServiceError } from "../../core/run/errors.ts";
import { buildReport, renderReportMarkdown } from "../../core/run/report.ts";
import { defineWorkflow } from "../../core/run/workflow.ts";
import {
	defineWorkflowPlugin,
	type WorkflowBuildContext,
} from "../../core/run/workflow-plugin.ts";
import { step } from "../../core/run/workflow-step.ts";
import { isMissingPath } from "../../utils/errors.ts";
import { consult } from "../page/agent.ts";
import { isUsableDocument } from "../page/design-document.ts";
import { initialPageState, type PageState } from "../page/state.ts";

type DocumentKind = "requirements" | "competitive" | "document";

const VERDICT_LABEL = {
	adopt: "可借鉴",
	adapt: "需调整",
	reject: "不适用",
} as const;
const PRIORITY_LABEL = { high: "高", medium: "中", low: "低" } as const;

const competitiveSchema = z
	.object({
		title: z.string().trim().min(1).max(200),
		summary: z.string().trim().min(1).max(2000),
		items: z
			.array(
				z
					.object({
						product: z.string().trim().min(1).max(200),
						practice: z.string().trim().min(1).max(1000),
						verdict: z.enum(["adopt", "adapt", "reject"]),
						reason: z.string().trim().min(1).max(1600),
						priority: z.enum(["high", "medium", "low"]),
						applicable: z.string().trim().max(1000).optional(),
						source: z.string().trim().max(500).optional(),
					})
					.strict(),
			)
			.min(1)
			.max(80),
		pending: z.array(z.string().trim().min(1).max(1000)).max(50).default([]),
	})
	.strict();
type CompetitiveReport = z.infer<typeof competitiveSchema>;

interface AttachmentSummary {
	readonly id: string;
	readonly name: string;
	readonly type: string;
	readonly path: string;
}

async function attachmentSummaries(
	workspace: string,
): Promise<readonly AttachmentSummary[]> {
	const dir = join(workspace, "attachments");
	let entries: string[];
	try {
		entries = (await readdir(dir, { withFileTypes: true }))
			.filter((entry) => entry.isDirectory())
			.map((entry) => entry.name)
			.sort();
	} catch (error) {
		if (isMissingPath(error)) return [];
		throw error;
	}
	const attachments: AttachmentSummary[] = [];
	for (const id of entries) {
		try {
			const metadata = JSON.parse(
				await readFile(join(dir, id, "metadata.json"), "utf8"),
			) as { name?: unknown; type?: unknown };
			if (
				typeof metadata.name !== "string" ||
				typeof metadata.type !== "string"
			)
				continue;
			attachments.push({
				id,
				name: metadata.name,
				type: metadata.type,
				path: `attachments/${id}/source${metadata.type}`,
			});
		} catch (error) {
			if (isMissingPath(error)) continue;
			throw error;
		}
	}
	return attachments;
}

function detectKind(input: string, taskType: string | undefined): DocumentKind {
	if (
		taskType === "requirements" ||
		taskType === "competitive" ||
		taskType === "document"
	)
		return taskType;
	const text = input.toLowerCase();
	if (/竞品|竞品分析|对标分析|competitive/u.test(text)) return "competitive";
	if (
		/word|docx|\.doc\b|ppt|pptx|幻灯片|演示文稿|套模板|图文转换|转\s*ppt/u.test(
			text,
		)
	)
		return "document";
	return "requirements";
}

function kindTitle(kind: DocumentKind): string {
	if (kind === "requirements") return "需求文档";
	if (kind === "competitive") return "竞品分析";
	return "文档制作";
}

function stripCodeFence(text: string): string {
	const trimmed = text.trim();
	const fenced = /^```(?:json|markdown|md)?\s*\n([\s\S]*?)\n```$/iu.exec(
		trimmed,
	);
	return (fenced?.[1] ?? trimmed).trim();
}

function parseCompetitive(text: string): CompetitiveReport {
	const candidate = stripCodeFence(text);
	let parsed: unknown;
	try {
		parsed = JSON.parse(candidate);
	} catch (error) {
		throw new Error(
			`竞品分析不是合法 JSON：${error instanceof Error ? error.message : String(error)}`,
			{
				cause: error,
			},
		);
	}
	const result = competitiveSchema.safeParse(parsed);
	if (!result.success)
		throw new Error(
			`竞品分析 JSON 结构不符合要求：${result.error.issues
				.map((issue) => `${issue.path.join(".") || "(根)"} ${issue.message}`)
				.join("；")}`,
		);
	return result.data;
}

function competitiveMarkdown(report: CompetitiveReport): string {
	const row = (value: string) =>
		value.replace(/\|/gu, "\\|").replace(/\r?\n/gu, " ");
	const lines = [
		`# ${report.title}`,
		"",
		`> ${report.summary}`,
		"",
		"| 参考产品/方案 | 具体做法 | 结论 | 优先级 | 理由与适用条件 | 来源 |",
		"| --- | --- | --- | --- | --- | --- |",
		...report.items.map((item) => {
			const applicability = item.applicable
				? `适用条件：${item.applicable}`
				: "";
			const reason = [item.reason, applicability].filter(Boolean).join("；");
			return `| ${row(item.product)} | ${row(item.practice)} | ${VERDICT_LABEL[item.verdict]} | ${PRIORITY_LABEL[item.priority]} | ${row(reason)} | ${row(item.source ?? "—")} |`;
		}),
		"",
		"## 待确认项",
		"",
		...(report.pending.length > 0
			? report.pending.map((item) => `- ${item}`)
			: ["- 本轮未记录待确认项。"]),
		"",
	];
	return `${lines.join("\n").trimEnd()}\n`;
}

function competitiveDeck(report: CompetitiveReport): Deck {
	const products = [...new Set(report.items.map((item) => item.product))];
	const slides: { title: string; bullets: string[] }[] = [
		{
			title: "总体结论",
			bullets: [
				report.summary,
				`共评估 ${report.items.length} 项做法，覆盖 ${products.length} 个参考对象。`,
			],
		},
	];
	for (const product of products) {
		const items = report.items.filter((item) => item.product === product);
		const chunks = Math.ceil(items.length / 7);
		for (let index = 0; index < chunks; index += 1) {
			const part = items.slice(index * 7, (index + 1) * 7);
			slides.push({
				title: (index === 0 ? product : `${product}（续）`).slice(0, 200),
				bullets: part.map((item) =>
					`${VERDICT_LABEL[item.verdict]}（优先级${PRIORITY_LABEL[item.priority]}）：${item.practice} —— ${item.reason}`.slice(
						0,
						2000,
					),
				),
			});
		}
	}
	if (report.pending.length > 0) {
		slides.push({
			title: "待确认项",
			bullets: report.pending.slice(0, 10).map((item) => item.slice(0, 2000)),
		});
	}
	return deckSchema.parse({
		title: report.title.slice(0, 200),
		subtitle: report.summary.slice(0, 300),
		slides,
		source: `参考对象：${products.join("、")}`.slice(0, 500),
	});
}

async function readOptional(path: string): Promise<string | undefined> {
	try {
		return await readFile(path, "utf8");
	} catch (error) {
		if (isMissingPath(error)) return undefined;
		throw error;
	}
}

async function writeText(path: string, text: string): Promise<void> {
	await mkdir(join(path, ".."), { recursive: true });
	await writeFile(path, text, "utf8");
}

function findingsFor(
	kind: DocumentKind,
	input: {
		readonly markdown: string;
		readonly deck?: Deck;
		readonly source?: string;
	},
): readonly Finding[] {
	if (kind === "requirements") {
		const text = input.markdown;
		const hasStories = /用户故事|US-\d+/u.test(text);
		const hasAcceptance = /验收标准|AC-\d+/u.test(text);
		const hasPending = /待确认/u.test(text);
		const hasSource = /来源|依据/u.test(text);
		const findings: Finding[] = [
			{
				check: "需求文档正文",
				level: text.trim().length >= 200 ? "pass" : "warn",
				message:
					text.trim().length >= 200
						? "PRD 已生成，包含可读正文。"
						: "PRD 正文较短，请确认是否已覆盖关键场景。",
				evidence: "prd.md",
				owner: "ux",
			},
			{
				check: "用户故事",
				level: hasStories ? "pass" : "fail",
				message: hasStories
					? "已写出用户故事或编号 US-xx。"
					: "缺少用户故事，无法核对使用者与价值。",
				evidence: hasStories
					? "prd.md 中检索到用户故事/US-xx"
					: "prd.md 未检索到用户故事/US-xx",
				owner: "ux",
			},
			{
				check: "验收标准",
				level: hasAcceptance ? "pass" : "fail",
				message: hasAcceptance
					? "已写出可验收的操作条件、动作与预期结果。"
					: "缺少验收标准，后续原型无法逐项复核。",
				evidence: hasAcceptance
					? "prd.md 中检索到验收标准/AC-xx"
					: "prd.md 未检索到验收标准/AC-xx",
				owner: "ux",
			},
			{
				check: "待确认项",
				level: hasPending ? "pass" : "warn",
				message: hasPending
					? "已单列待确认项。"
					: "未标明待确认项，请确认是否有未决定口径。",
				evidence: "prd.md 章节检查",
				owner: "ux",
			},
			{
				check: "依据来源",
				level: hasSource ? "pass" : "warn",
				message: hasSource
					? "已标注需求来源或依据。"
					: "未标注来源，无法区分用户输入与推断。",
				evidence: "prd.md 章节检查",
				owner: "ux",
			},
		];
		return findings;
	}
	if (kind === "competitive") {
		const deck = input.deck;
		const findings: Finding[] = [
			{
				check: "竞品分析结构",
				level: "pass",
				message: "竞品分析 JSON 通过结构校验，包含结论、优先级与理由。",
				evidence: "competitive-analysis.json",
				owner: "ux",
			},
			{
				check: "可编辑 PPT",
				level: deck ? "pass" : "fail",
				message: deck
					? `已生成可编辑 PPT（含封面共 ${deck.slides.length + 1} 页）。`
					: "未生成 PPT。",
				evidence: "competitive-analysis.pptx",
				owner: "ux",
			},
		];
		return findings;
	}
	const deck = input.deck;
	return [
		{
			check: "源文档读取",
			level: "pass",
			message: input.source
				? `已读取源文档：${input.source}`
				: "已读取提纲内容。",
			evidence: input.source ?? "outline.md",
			owner: "ux",
		},
		{
			check: "可编辑 PPT",
			level: deck ? "pass" : "fail",
			message: deck
				? `已生成可编辑 PPT（含封面共 ${deck.slides.length + 1} 页）。`
				: "未生成 PPT。",
			evidence: "deck.pptx",
			owner: "ux",
		},
	];
}

/** Documents workflow: requirements PRD, competitive analysis or Word-to-editable-PPT. */
function createDocumentsWorkflow(
	context: WorkflowBuildContext,
): ReturnType<typeof defineWorkflow<PageState>> {
	const kind = detectKind(context.requestText ?? "", context.task?.taskType);
	const role =
		context.spec?.steps.find((item) => item.id === "generate")?.role ?? "ux";
	const member =
		context.experts.find((expert) => expert.id === role) ??
		context.experts.find((expert) => expert.id === "ux");
	const model = context.spec?.steps.find(
		(item) => item.id === "generate",
	)?.model;
	const answerer = context.answerer;
	const skillName =
		kind === "requirements"
			? "ceair-requirements"
			: kind === "competitive"
				? "ceair-competitive-analysis"
				: "ceair-document-production";
	const skill = context.skills.find((item) => item.meta.name === skillName);
	const resourceRoot = context.resourceRoot;

	const syncTaskFile = async (state: PageState, workspace: string) => {
		const attachments = await attachmentSummaries(workspace);
		const lines = [
			"# 任务说明",
			"",
			`- 任务类型：${kindTitle(kind)}（${kind}）`,
			`- 原始需求：${context.requestText ?? state.input}`,
			...(state.clarifications.length > 0
				? [
						"",
						"# 人工补充",
						"",
						...state.clarifications.map((item) => `- ${item}`),
					]
				: []),
			"",
			"# 附件",
			"",
			...(attachments.length > 0
				? attachments.map(
						(item) => `- ${item.name}（${item.type}，路径 ${item.path}）`,
					)
				: ["- 本轮没有附件。"]),
			"",
		];
		await writeText(join(workspace, "ledger", "task.md"), lines.join("\n"));
		await writeText(
			join(workspace, "ledger", "attachments.json"),
			`${JSON.stringify(attachments, null, 2)}\n`,
		);
		return attachments;
	};

	const workflow = defineWorkflow<PageState>({
		id: context.spec?.id ?? "documents",
		title: context.spec?.title ?? "文档与报告",
		init: (input) => ({
			...initialPageState(input),
			taskKind: kind,
			previewEntry: "",
			documentKind: kind,
			documentFiles: [],
		}),
		steps: [
			step("prepare", "准备输入与任务类型", async (ctx) => {
				ctx.state.taskKind = kind;
				ctx.state.documentKind = kind;
				const attachments = await syncTaskFile(ctx.state, ctx.workspace);
				const documentFiles = attachments
					.filter((item) => item.type === ".docx")
					.map((item) => item.path);
				ctx.state.documentFiles = documentFiles;
				ctx.state.experts["attachments"] =
					`${attachments.length} 个附件：${attachments.map((item) => item.name).join("、") || "无"}`;
			}),
			step(
				"generate",
				kind === "requirements"
					? "生成需求文档 PRD"
					: kind === "competitive"
						? "生成竞品分析"
						: "生成演示提纲",
				async (ctx) => {
					const attachments = await syncTaskFile(ctx.state, ctx.workspace);
					await mkdir(join(ctx.workspace, "documents"), { recursive: true });
					const expected =
						kind === "requirements"
							? "documents/prd.md"
							: kind === "competitive"
								? "documents/competitive-analysis.json"
								: "documents/outline.md";
					const instructions = [
						`# 角色`,
						member
							? `${member.title}\n${member.instructions ?? member.brief}`
							: "文档专家",
						...(skill ? ["", "# 技能指引", skill.body] : []),
						"",
						"# 本轮任务",
						kindTitle(kind),
						"",
						context.requestText ?? ctx.input,
						...(ctx.state.clarifications.length > 0
							? [
									"",
									"# 已确认补充",
									...ctx.state.clarifications.map((item) => `- ${item}`),
								]
							: []),
						"",
						"# 可用附件",
						...(attachments.length > 0
							? attachments.map(
									(item) =>
										`- ${item.name}（${item.type}）：读取 ${item.path} 或 attachments/${item.id}/text.txt`,
								)
							: ["- 本轮没有附件。"]),
						"",
						"# 交付要求",
						`把完整结果写入 ${expected}。只依据本轮输入、附件与已提供规范；缺少依据时在文档中明确标注「待确认」，不要编造事实。`,
						kind === "requirements"
							? "PRD 必须包含：背景与目标、使用者与场景、用户故事（US-xx）、功能需求、业务规则、验收标准（AC-xx，写清操作条件/动作/预期结果）、待确认项、来源与依据。"
							: kind === "competitive"
								? "只写 documents/competitive-analysis.json，严格符合技能指引中的 JSON 结构：每条包含 product、practice、verdict（adopt/adapt/reject）、reason、priority（high/medium/low）、applicable、source；pending 为字符串数组。"
								: "写出完整 Markdown 提纲：第一行 # 标题，随后用 ## 表示每页标题和 - 列表要点；至少 3 页正文内容。",
					].join("\n");
					const replyText = (
						await consult(
							ctx.runtime,
							{
								role,
								cwd: ctx.workspace,
								...(model === undefined ? {} : { model }),
								prompt: instructions,
								tools: ["read", "write", "edit"],
								skills: [],
							},
							ctx.emit,
							ctx.signal,
							answerer,
						)
					).text;
					let text =
						(await readOptional(join(ctx.workspace, expected)))?.trim() ?? "";
					if (text.length === 0) text = stripCodeFence(replyText);
					if (text.length === 0)
						throw new ExternalServiceError(
							"模型网关",
							`${member?.title ?? "文档专家"} 没有生成 ${expected}`,
						);
					await writeText(join(ctx.workspace, expected), `${text}\n`);
					if (kind === "requirements" && !isUsableDocument(text))
						throw new ExternalServiceError(
							"文档生成",
							`${expected} 缺少 Markdown 标题与分节，无法作为需求文档交付`,
						);
					if (kind === "competitive") parseCompetitive(text);
					if (kind === "document")
						outlineFromMarkdown(text, basename(expected));
					ctx.state.experts[role] = text;
					ctx.state.experts["documents.raw"] = replyText;
				},
				{
					when: (state) =>
						kind === "document" && (state.documentFiles?.length ?? 0) > 0
							? "已上传 Word 文档，直接按东航模板转换，无需重写内容"
							: undefined,
				},
			),
			step("render", "生成交付文件与检查报告", async (ctx) => {
				const template: PptTemplate = await loadPptTemplate(
					resourceRoot,
					"eastern",
				);
				const out: Artifact[] = [];
				const findings: Finding[] = [];
				if (kind === "requirements") {
					const markdown =
						(
							await readOptional(join(ctx.workspace, "documents", "prd.md"))
						)?.trim() ?? "";
					if (markdown.length === 0)
						throw new ExternalServiceError("文档生成", "缺少 documents/prd.md");
					out.push({
						name: "prd.md",
						kind: "markdown",
						contents: `${markdown}\n`,
					});
					findings.push(...findingsFor("requirements", { markdown }));
				} else if (kind === "competitive") {
					const raw =
						(
							await readOptional(
								join(ctx.workspace, "documents", "competitive-analysis.json"),
							)
						)?.trim() ?? "";
					if (raw.length === 0)
						throw new ExternalServiceError(
							"文档生成",
							"缺少 documents/competitive-analysis.json",
						);
					let report: CompetitiveReport;
					try {
						report = parseCompetitive(raw);
						await writeText(
							join(ctx.workspace, "documents", "competitive-analysis.json"),
							`${JSON.stringify(report, null, 2)}\n`,
						);
					} catch (error) {
						findings.push({
							check: "竞品分析结构",
							level: "fail",
							message: error instanceof Error ? error.message : String(error),
							evidence: "competitive-analysis.json",
							owner: role,
						});
						throw error;
					}
					const markdown = competitiveMarkdown(report);
					const deck = competitiveDeck(report);
					const pptx = buildPptx(deck, template);
					await writeText(
						join(ctx.workspace, "documents", "competitive-analysis.md"),
						markdown,
					);
					await mkdir(join(ctx.workspace, "documents"), { recursive: true });
					await writeFile(
						join(ctx.workspace, "documents", "competitive-analysis.pptx"),
						pptx,
					);
					out.push(
						{
							name: "competitive-analysis.md",
							kind: "markdown",
							contents: markdown,
						},
						{
							name: "competitive-analysis.json",
							kind: "json",
							contents: `${JSON.stringify(report, null, 2)}\n`,
						},
						{
							name: "competitive-analysis.pptx",
							kind: "pptx",
							contents: pptx,
						},
					);
					findings.push(...findingsFor("competitive", { markdown, deck }));
					const products = new Set(report.items.map((item) => item.product));
					findings.push({
						check: "改进建议优先级",
						level: "pass",
						message: `每项做法均给出结论、理由与优先级；覆盖 ${products.size} 个参考对象。`,
						evidence: `competitive-analysis.json · ${report.items.length} 项`,
						owner: role,
					});
					if (!report.items.some((item) => item.verdict === "reject"))
						findings.push({
							check: "不适用项说明",
							level: "warn",
							message: "本轮没有记录不适用做法，请确认是否已评估适用边界。",
							evidence: "competitive-analysis.json 中 verdict 均为 adopt/adapt",
							owner: role,
						});
					if (report.pending.length > 0)
						findings.push({
							check: "待确认项",
							level: "warn",
							message: `存在 ${report.pending.length} 项待确认条件，交付前请业务负责人核对。`,
							evidence: report.pending.slice(0, 5).join("；"),
							owner: role,
						});
					else
						findings.push({
							check: "待确认项",
							level: "pass",
							message: "本轮未记录待确认项。",
							evidence: "competitive-analysis.json · pending=[]",
							owner: role,
						});
				} else {
					const files = ctx.state.documentFiles ?? [];
					let deck: Deck;
					let source: string | undefined;
					const firstFile = files[0];
					if (firstFile !== undefined) {
						source = firstFile;
						const bytes = await readFile(join(ctx.workspace, firstFile));
						deck = outlineFromDocx(
							bytes,
							basename(firstFile).replace(/\.docx$/iu, ""),
						);
						await recordDocxSource(ctx.workspace, bytes);
					} else {
						const markdown =
							(
								await readOptional(
									join(ctx.workspace, "documents", "outline.md"),
								)
							)?.trim() ?? "";
						if (markdown.length === 0)
							throw new ExternalServiceError(
								"文档生成",
								"缺少 documents/outline.md",
							);
						deck = outlineFromMarkdown(markdown, basename(ctx.workspace));
						await writeText(
							join(ctx.workspace, "documents", "outline.md"),
							renderOutlineMarkdown(deck),
						);
					}
					const pptx = buildPptx(deck, template);
					const outline = renderOutlineMarkdown(deck);
					await writeText(
						join(ctx.workspace, "documents", "outline.md"),
						outline,
					);
					await writeFile(join(ctx.workspace, "documents", "deck.pptx"), pptx);
					out.push(
						{ name: "outline.md", kind: "markdown", contents: outline },
						{ name: "deck.pptx", kind: "pptx", contents: pptx },
					);
					findings.push(
						...findingsFor("document", {
							markdown: outline,
							deck,
							...(source ? { source } : {}),
						}),
					);
					if (files.length > 1)
						findings.push({
							check: "多份 Word 附件",
							level: "warn",
							message: `本轮有 ${files.length} 份 Word 附件，仅转换了第一份 ${files[0]}。`,
							evidence: files.join("、"),
							owner: role,
						});
				}
				ctx.state.findings = findings;
				const report = buildReport(findings);
				ctx.state.report = report;
				out.push({
					name: "report.md",
					kind: "markdown",
					contents: renderReportMarkdown(report, {
						title: `${kindTitle(kind)}检查`,
						input: ctx.input,
						createdAt: new Date().toISOString(),
					}),
				});
				ctx.state.artifacts = out;
			}),
			step("deliver", "交付文档", async ({ state }) => {
				if (state.artifacts.length === 0)
					throw new Error("没有可交付的文档文件");
			}),
		],
	});
	return workflow;
}

async function recordDocxSource(
	workspace: string,
	bytes: Uint8Array,
): Promise<void> {
	await writeText(
		join(workspace, "documents", "source.json"),
		`${JSON.stringify({ type: "docx", bytes: bytes.byteLength, sha256: createHash("sha256").update(bytes).digest("hex") }, null, 2)}\n`,
	);
}

export const documentsPlugin = defineWorkflowPlugin<PageState>({
	id: "documents",
	create(context) {
		return createDocumentsWorkflow(context);
	},
});
