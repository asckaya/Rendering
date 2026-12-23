import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strToU8, zipSync } from "fflate";
import { Pool } from "pg";
import { loadConfig } from "../src/config.ts";
import { createKnowledgeTool } from "../src/core/agents/knowledge-tool.ts";
import type { KnowledgeEmbedder } from "../src/core/knowledge/embedding.ts";
import { vectorLiteral } from "../src/core/knowledge/embedding.ts";
import {
	KnowledgeParseError,
	parseKnowledgeDocument,
} from "../src/core/knowledge/parse.ts";
import { rrfMerge } from "../src/core/knowledge/rrf.ts";
import {
	knowledgeQueryTokens,
	knowledgeTokens,
} from "../src/core/knowledge/tokenize.ts";
import { serve } from "../src/modes/http/index.ts";
import {
	createKnowledgeService,
	KnowledgeError,
	type KnowledgeService,
} from "../src/services/knowledge-service.ts";

const encoder = new TextEncoder();

function textBytes(text: string): Uint8Array {
	return encoder.encode(text);
}

function docxBytes(paragraphs: readonly { style?: string; text: string }[]) {
	const body = paragraphs
		.map(
			(paragraph) =>
				`<w:p>${paragraph.style ? `<w:pPr><w:pStyle w:val="${paragraph.style}"/></w:pPr>` : ""}<w:r><w:t>${paragraph.text}</w:t></w:r></w:p>`,
		)
		.join("");
	const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`;
	return zipSync({
		"[Content_Types].xml": strToU8(
			'<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>',
		),
		"word/document.xml": strToU8(xml),
	});
}

function buildPdf(objects: readonly string[]) {
	let pdf = "%PDF-1.4\n";
	const offsets = [0];
	for (const [index, obj] of objects.entries()) {
		offsets.push(Buffer.byteLength(pdf));
		pdf += `${index + 1} 0 obj\n${obj}\nendobj\n`;
	}
	const offset = Buffer.byteLength(pdf);
	const size = objects.length + 1;
	pdf += `xref\n0 ${size}\n0000000000 65535 f \n${offsets
		.slice(1)
		.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`)
		.join(
			"",
		)}trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF`;
	return Buffer.from(pdf);
}

function textPdf(text: string): Buffer {
	const stream = `BT /F1 12 Tf 20 100 Td (${text}) Tj ET`;
	return buildPdf([
		"<< /Type /Catalog /Pages 2 0 R >>",
		"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
		"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
		"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
		`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
	]);
}

describe("knowledge document parsing", () => {
	it("splits Markdown headings into coded, chunked entries and keeps the document title", async () => {
		const parsed = await parseKnowledgeDocument(
			"设计规范.md",
			textBytes(
				"# 东航设计规范\n\n## [A12] 异常列表\n大字版字号 18 px，行高 28 px。\n\n## B2 按钮间距\n按钮间距 8 px。\n\n## 颜色\n主色 #0B318F。",
			),
		);
		expect(parsed.title).toBe("东航设计规范");
		expect(parsed.sourceType).toBe("markdown");
		expect(
			parsed.entries.map((entry) => [entry.code, entry.title, entry.kind]),
		).toEqual([
			["A12", "异常列表", "clause"],
			["B2", "按钮间距", "clause"],
			["E003", "颜色", "clause"],
		]);

		const long = await parseKnowledgeDocument(
			"长条款.md",
			textBytes(
				`## [A12] 长条款\n\n${"甲".repeat(1500)}\n\n## [A12] 重复编号\n\n${"乙".repeat(1500)}\n\n${"丙".repeat(1500)}`,
			),
		);
		expect(long.entries.map((entry) => entry.code)).toEqual([
			"A12",
			"A12-2",
			"A12-2-2",
		]);
		expect(long.entries[0]?.content).toHaveLength(1500);
	});

	it("parses JSON, HTML, plain text, DOCX and PDF documents without running scripts", async () => {
		const structured = await parseKnowledgeDocument(
			"组件库.json",
			textBytes(
				JSON.stringify({
					title: "东航组件库",
					entries: [
						{
							code: "C1",
							title: "主按钮",
							kind: "component",
							content: "主按钮高度 40 px。",
							sourcePage: 3,
							metadata: { owner: "设计组" },
						},
						{
							id: "C2",
							title: "数据表格",
							content: "支持固定表头与多行文本。",
						},
					],
				}),
			),
		);
		expect(structured).toMatchObject({
			sourceType: "json",
			title: "东航组件库",
		});
		expect(structured.entries[1]).toMatchObject({ code: "C2", kind: "clause" });

		const html = await parseKnowledgeDocument(
			"规范.html",
			textBytes(
				"<html><body><h1>规范</h1><p>正文段落</p><script>runDangerousCode()</script></body></html>",
			),
		);
		expect(html.entries[0]?.kind).toBe("general");
		expect(html.entries[0]?.content).toContain("正文段落");
		expect(html.entries[0]?.content).not.toContain("runDangerousCode");

		const docx = await parseKnowledgeDocument(
			"看板方案.docx",
			docxBytes([
				{ style: "Title", text: "运行异常看板" },
				{ style: "Heading1", text: "A12 异常列表" },
				{ text: "大字版字号 18 px" },
			]),
		);
		expect(docx.sourceType).toBe("docx");
		expect(docx.entries.some((entry) => entry.code === "A12")).toBe(true);

		const pdf = await parseKnowledgeDocument(
			"budget.pdf",
			textPdf("Flight budget reference"),
		);
		expect(pdf.sourceType).toBe("pdf");
		expect(pdf.entries[0]?.content).toContain("Flight budget reference");
	});

	it("rejects empty, unsupported, title-only and malformed documents", async () => {
		await expect(
			parseKnowledgeDocument("empty.md", new Uint8Array()),
		).rejects.toThrow("知识文档为空");
		await expect(
			parseKnowledgeDocument("a.exe", textBytes("MZ")),
		).rejects.toThrow("不支持的知识文档格式");
		await expect(
			parseKnowledgeDocument("title.md", textBytes("# 只有标题")),
		).rejects.toThrow("正文内容");
		await expect(
			parseKnowledgeDocument("bad.json", textBytes("{}")),
		).rejects.toThrow("entries");
		await expect(
			parseKnowledgeDocument("bad.docx", textBytes("not-a-zip")),
		).rejects.toThrow("Word .docx");
		await expect(
			parseKnowledgeDocument("bad.md", textBytes("## [A12] 标题")),
		).rejects.toBeInstanceOf(KnowledgeParseError);
	});
});

describe("knowledge retrieval primitives", () => {
	it("shares ASCII words and overlapping CJK bigrams between stored text and queries", () => {
		expect([...knowledgeTokens("A12 异常列表 UI 18px")].sort()).toEqual(
			["18px", "a12", "ui", "列表", "常列", "异常"].sort(),
		);
		expect(knowledgeQueryTokens("异常列表")).toEqual(["异常", "常列", "列表"]);
	});

	it("merges two rankings with reciprocal rank fusion and deduplicates ids", () => {
		const merged = rrfMerge(
			[
				[
					{ id: "a", text: "keyword" },
					{ id: "b", text: "keyword" },
				],
				[
					{ id: "b", text: "vector" },
					{ id: "c", text: "vector" },
				],
			],
			(item) => item.id,
			3,
		);
		expect(merged.map((item) => item.id)).toEqual(["b", "a", "c"]);
		expect(vectorLiteral([1, 0.5])).toBe("[1,0.5]");
		expect(() => vectorLiteral([])).toThrow("有限数值");
	});
});

const BASE_URL = process.env.RENDERING_KNOWLEDGE_TEST_URL;
const hasPostgres = typeof BASE_URL === "string" && BASE_URL.length > 0;

function testDatabaseUrl(): string {
	if (!BASE_URL) throw new Error("missing test database URL");
	return BASE_URL;
}

function latestVersionId(detail: { latestVersion?: { id: string } }): string {
	const id = detail.latestVersion?.id;
	if (!id) throw new Error("latest version missing");
	return id;
}

describe("knowledge_search agent tool", () => {
	const hit = {
		entryId: "entry-1",
		sourceId: "source-1",
		versionId: "version-1",
		code: "A12",
		title: "异常列表",
		kind: "clause" as const,
		content: "大字版字号 18 px，行高 28 px。",
		sourcePage: 5,
		metadata: {},
		sourceTitle: "东航设计规范",
		version: 2,
		project: "机务项目",
	};
	function run(tool: ReturnType<typeof createKnowledgeTool>, input: unknown) {
		return tool.execute("call-1", input as never, undefined, undefined, {
			cwd: process.cwd(),
		} as never);
	}

	it("forwards the query and returns citable code, version and source", async () => {
		const requests: unknown[] = [];
		const tool = createKnowledgeTool({
			async search(request) {
				requests.push(request);
				return { query: request.query, hits: [hit] };
			},
		});
		expect(tool.name).toBe("knowledge_search");
		const result = await run(tool, {
			query: "异常列表 字号",
			kind: "clause",
			limit: 2,
		});
		expect(requests).toEqual([
			{ query: "异常列表 字号", kind: "clause", limit: 2 },
		]);
		const content = result.content[0];
		expect(content?.type).toBe("text");
		if (content?.type === "text") {
			expect(content.text).toContain("A12 · v2 · 异常列表");
			expect(content.text).toContain("来源：东航设计规范，第 5 页");
		}
	});

	it("explains an empty result and rejects invalid tool arguments", async () => {
		const tool = createKnowledgeTool({
			async search(request) {
				return { query: request.query, hits: [] };
			},
		});
		const empty = await run(tool, { query: "不存在的术语" });
		const content = empty.content[0];
		expect(content?.type).toBe("text");
		if (content?.type === "text") expect(content.text).toContain("未检索到");
		await expect(run(tool, { query: "   " })).rejects.toThrow(
			"knowledge_search 参数不正确",
		);
		await expect(run(tool, { query: "字号", limit: 20 })).rejects.toThrow(
			"knowledge_search 参数不正确",
		);
	});
});

describe.skipIf(!hasPostgres)(
	"knowledge service on PostgreSQL + pgvector",
	() => {
		let admin: Pool;
		let databaseName: string;
		let root: string;
		let service: KnowledgeService;

		beforeAll(async () => {
			if (!BASE_URL) throw new Error("missing test database URL");
			databaseName = `knowledge_test_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
			admin = new Pool({ connectionString: BASE_URL });
			await admin.query(`CREATE DATABASE "${databaseName}"`);
			const url = new URL(BASE_URL);
			url.pathname = `/${databaseName}`;
			root = await mkdtemp(join(tmpdir(), "rendering-knowledge-pg-"));
			service = await createKnowledgeService({
				rootDir: root,
				databaseUrl: url.toString(),
			});
		});

		afterAll(async () => {
			await service.close();
			await admin.query(
				`DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`,
			);
			await admin.end();
			await rm(root, { recursive: true, force: true });
		});

		it("keeps drafts out of search, publishes and supersedes versions, and supports rollback", async () => {
			const imported = await service.importDocument({
				name: "设计规范.md",
				bytes: textBytes("## [A12] 异常列表\n机务旧版字号 16 px。"),
				project: "service-lifecycle",
				publish: false,
				createdBy: "tester",
			});
			expect(imported.latestVersion).toMatchObject({
				version: 1,
				status: "draft",
			});
			expect(
				await service.search({
					query: "异常列表",
					project: "service-lifecycle",
				}),
			).toEqual({ query: "异常列表", hits: [] });

			const versionOne = latestVersionId(imported);
			const published = await service.publish(versionOne);
			expect(published.publishedVersion).toMatchObject({
				version: 1,
				status: "published",
			});
			const first = await service.search({
				query: "异常列表",
				project: "service-lifecycle",
			});
			expect(first.hits).toHaveLength(1);
			expect(first.hits[0]).toMatchObject({ code: "A12", version: 1 });

			const second = await service.importDocument({
				name: "设计规范.md",
				bytes: textBytes("## [A12] 异常列表\n机务新版字号 18 px。"),
				sourceId: imported.id,
				publish: true,
				note: "字号调整",
				createdBy: "tester",
			});
			expect(second.publishedVersion).toMatchObject({
				version: 2,
				status: "published",
			});
			expect(
				second.versions.find((version) => version.version === 1)?.status,
			).toBe("superseded");
			const hits = await service.search({
				query: "异常列表",
				project: "service-lifecycle",
			});
			expect(hits.hits[0]).toMatchObject({ code: "A12", version: 2 });
			expect(hits.hits[0]?.content).toContain("18 px");

			const rolledBack = await service.publish(versionOne);
			expect(rolledBack.publishedVersion).toMatchObject({
				version: 1,
				status: "published",
			});
		});

		it("scopes project visibility and freezes published versions in run snapshots", async () => {
			const global = await service.importDocument({
				name: "全局规范.md",
				bytes: textBytes("## G1 全局规则\n所有项目共用规范。"),
				project: null,
				publish: true,
				createdBy: "tester",
			});
			const project = await service.importDocument({
				name: "机务规范.md",
				bytes: textBytes("## [A12] 异常列表\n机务旧版字号 16 px。"),
				project: "snapshot-project",
				publish: true,
				createdBy: "tester",
			});
			const globalVersion = latestVersionId(global);
			const projectVersion = latestVersionId(project);
			const snapshot = await service.snapshot("snapshot-project");
			expect(snapshot.versionIds).toContain(globalVersion);
			expect(snapshot.versionIds).toContain(projectVersion);
			expect((await service.snapshot("other-project")).versionIds).toEqual([
				globalVersion,
			]);

			const frozen = service.query(snapshot, "snapshot-project");
			const other = await service.search({
				query: "异常列表",
				project: "other-project",
			});
			expect(other.hits).toEqual([]);
			expect(
				(
					await service.search({
						query: "全局规则",
						project: "other-project",
					})
				).hits.map((hit) => hit.code),
			).toEqual(["G1"]);

			await service.importDocument({
				name: "机务规范.md",
				bytes: textBytes("## [A12] 异常列表\n机务新版字号 18 px。"),
				sourceId: project.id,
				publish: true,
				createdBy: "tester",
			});
			const observed = await frozen.search({ query: "异常列表" });
			expect(observed.hits).toHaveLength(1);
			expect(observed.hits[0]).toMatchObject({ code: "A12", version: 1 });
			expect(observed.hits[0]?.content).toContain("16 px");
		});

		it("stores text vectors and merges keyword and semantic rankings with RRF", async () => {
			const embedder: KnowledgeEmbedder = {
				model: "test-embedding",
				async embed(texts) {
					return texts.map((text) =>
						text.includes("关键词") ? [0, 1, 0] : [1, 0, 0],
					);
				},
			};
			const url = new URL(testDatabaseUrl());
			url.pathname = `/${databaseName}`;
			const semantic = await createKnowledgeService({
				rootDir: root,
				databaseUrl: url.toString(),
				embedder,
			});
			try {
				await semantic.importDocument({
					name: "词法条目.md",
					bytes: textBytes("## K1 关键词条目\n异常列表 关键词匹配。"),
					project: "vector-project",
					publish: true,
					createdBy: "tester",
				});
				await semantic.importDocument({
					name: "语义条目.md",
					bytes: textBytes("## S2 语义条目\n大字版规则 与查询语义接近。"),
					project: "vector-project",
					publish: true,
					createdBy: "tester",
				});
				const result = await semantic.search({
					query: "异常列表",
					project: "vector-project",
					limit: 2,
				});
				expect(result.hits.map((hit) => hit.code).sort()).toEqual(["K1", "S2"]);
			} finally {
				await semantic.close();
			}
		});

		it("rejects invalid input with explicit knowledge errors", async () => {
			await expect(
				service.search({ query: "   ", project: "service-lifecycle" }),
			).rejects.toBeInstanceOf(KnowledgeError);
			await expect(
				service.importDocument({
					name: "bad.exe",
					bytes: textBytes("MZ"),
					createdBy: "tester",
				}),
			).rejects.toMatchObject({ status: 400, code: "INVALID_DOCUMENT" });
			await expect(service.publish("missing-version")).rejects.toMatchObject({
				status: 404,
				code: "VERSION_NOT_FOUND",
			});
			await expect(service.source("missing-source")).resolves.toBeUndefined();
		});

		it("serves knowledge import, publish, list and scoped search over HTTP", async () => {
			const httpDb = `knowledge_http_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
			await admin.query(`CREATE DATABASE "${httpDb}"`);
			const url = new URL(testDatabaseUrl());
			url.pathname = `/${httpDb}`;
			const httpRoot = await mkdtemp(
				join(tmpdir(), "rendering-knowledge-http-"),
			);
			for (const dir of [
				"config/design-systems/eastern",
				"config/design-templates/sample",
				"config/workflows",
			])
				await mkdir(join(httpRoot, dir), { recursive: true });
			await writeFile(
				join(httpRoot, "config/workflows/page.yaml"),
				"id: page\ntitle: 页面\nsteps:\n  - id: deliver\n    title: 交付\n    kind: deliver\n",
			);
			const config = await loadConfig({
				cwd: httpRoot,
				root: httpRoot,
				values: {
					models: [
						{
							alias: "test",
							provider: "test",
							baseUrl: "http://127.0.0.1:1/v1",
							api: "openai-completions",
							modelId: "test",
						},
					],
					experts: [],
				},
			});
			const server = await serve({
				config,
				port: 0,
				knowledgeDatabaseUrl: url.toString(),
			});
			const headers = {
				Authorization: `Bearer ${server.token}`,
				"Content-Type": "application/json",
			};
			const call = (path: string, init: RequestInit = {}) =>
				fetch(`${server.url}${path}`, {
					...init,
					headers: { ...headers, ...(init.headers ?? {}) },
				});
			try {
				expect((await fetch(`${server.url}/knowledge`)).status).toBe(401);
				expect((await call("/knowledge")).status).toBe(200);
				const invalidEncoding = await call("/knowledge/import", {
					method: "POST",
					body: JSON.stringify({ name: "规范.md", content: "@@@" }),
				});
				expect(invalidEncoding.status).toBe(400);
				const imported = await call("/knowledge/import", {
					method: "POST",
					body: JSON.stringify({
						name: "设计规范.md",
						content: Buffer.from(
							"## [A12] 异常列表\n大字版字号 18 px，行高 28 px。",
						).toString("base64"),
						title: "东航设计规范",
						project: "机务项目",
						note: "首版",
					}),
				});
				expect(imported.status).toBe(201);
				const detail = (await imported.json()) as {
					id: string;
					latestVersion: { id: string; status: string };
				};
				expect(detail.latestVersion.status).toBe("draft");
				const draftSearch = await call(
					`/knowledge/search?q=${encodeURIComponent("异常列表")}&project=${encodeURIComponent("机务项目")}`,
				);
				expect(
					((await draftSearch.json()) as { hits: unknown[] }).hits,
				).toEqual([]);
				const published = await call(
					`/knowledge/versions/${detail.latestVersion.id}/publish`,
					{ method: "POST", body: "{}" },
				);
				expect(published.status).toBe(200);
				const search = await call(
					`/knowledge/search?q=${encodeURIComponent("异常列表")}&project=${encodeURIComponent("机务项目")}&kind=clause&limit=5`,
				);
				expect(search.status).toBe(200);
				const result = (await search.json()) as {
					hits: { code: string; version: number; project: string }[];
				};
				expect(result.hits[0]).toMatchObject({
					code: "A12",
					version: 1,
					project: "机务项目",
				});
				expect((await call("/knowledge/search?q=x&kind=bad")).status).toBe(400);
				expect((await call("/knowledge/search?q=x&limit=11")).status).toBe(400);
				expect((await call("/knowledge/search?q=")).status).toBe(400);
				const source = await call(
					`/knowledge/sources/${detail.id}?version=${detail.latestVersion.id}`,
				);
				expect(source.status).toBe(200);
				expect((await call("/knowledge/sources/missing")).status).toBe(404);
				const listed = (await (await call("/knowledge")).json()) as {
					sources: { id: string; publishedVersion?: { version: number } }[];
				};
				expect(listed.sources[0]?.publishedVersion?.version).toBe(1);
			} finally {
				await server.close();
				await admin.query(`DROP DATABASE IF EXISTS "${httpDb}" WITH (FORCE)`);
				await rm(httpRoot, { recursive: true, force: true });
			}
		});
	},
);
