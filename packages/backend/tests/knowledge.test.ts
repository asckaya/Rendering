import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import {
	cp,
	mkdir,
	mkdtemp,
	readdir,
	readFile,
	rm,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { strToU8, zipSync } from "fflate";
import { loadConfig } from "../src/config.ts";
import type { AgentRequest } from "../src/core/agents/agent-runtime.ts";
import { createKnowledgeTool } from "../src/core/agents/knowledge-tool.ts";
import type { FileConfig } from "../src/core/config/config-schema.ts";
import type { RenderingConfig } from "../src/core/config/spec.ts";
import {
	KnowledgeParseError,
	parseKnowledgeDocument,
} from "../src/core/knowledge/parse.ts";
import {
	knowledgeQueryTokens,
	knowledgeTokens,
} from "../src/core/knowledge/tokenize.ts";
import type {
	KnowledgeQuery,
	KnowledgeSearchResult,
} from "../src/core/knowledge/types.ts";
import { openDatabase } from "../src/core/run/database.ts";
import { SqliteRunStore } from "../src/core/run/sqlite-run-store.ts";
import { serve } from "../src/modes/http/index.ts";
import {
	createKnowledgeService,
	KnowledgeError,
} from "../src/services/knowledge-service.ts";
import { createRendering } from "../src/services/rendering-service.ts";
import { workspaceRoot } from "../src/workspace-root.ts";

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
		expect(long.entries[1]?.title).toBe("重复编号");
		expect(long.entries[2]?.title).toBe("重复编号");
	});

	it("parses structured JSON, HTML, plain text, DOCX and PDF knowledge documents", async () => {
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
		expect(structured.entries[0]).toMatchObject({
			code: "C1",
			kind: "component",
			sourcePage: 3,
			metadata: { owner: "设计组" },
		});
		expect(structured.entries[1]).toMatchObject({
			code: "C2",
			kind: "clause",
		});

		const html = await parseKnowledgeDocument(
			"规范.html",
			textBytes(
				"<html><body><h1>规范</h1><p>正文段落</p><script>runDangerousCode()</script></body></html>",
			),
		);
		expect(html.sourceType).toBe("html");
		expect(html.entries[0]?.kind).toBe("general");
		expect(html.entries[0]?.content).toContain("正文段落");
		expect(html.entries[0]?.content).not.toContain("runDangerousCode");

		const text = await parseKnowledgeDocument(
			"笔记.txt",
			textBytes("  纯文本说明  "),
		);
		expect(text.sourceType).toBe("text");
		expect(text.entries).toHaveLength(1);
		expect(text.entries[0]).toMatchObject({
			code: "E001",
			kind: "general",
			content: "纯文本说明",
		});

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
			parseKnowledgeDocument("bad.pdf", textBytes("%PDF-1.4 broken")),
		).rejects.toThrow("PDF 解析失败");
		await expect(
			parseKnowledgeDocument("bad.md", textBytes("## [A12] 标题")),
		).rejects.toThrow(KnowledgeParseError);
	});
});

describe("knowledge tokenization", () => {
	it("shares ASCII words and overlapping CJK bigrams between indexing and queries", () => {
		expect([...knowledgeTokens("A12 异常列表 UI 18px")].sort()).toEqual(
			["18px", "a12", "ui", "列表", "常列", "异常"].sort(),
		);
		expect(knowledgeQueryTokens("异常列表")).toEqual(["异常", "常列", "列表"]);
		expect(knowledgeTokens("字")).toEqual(["字"]);
		expect(knowledgeTokens("Ａ１２")).toEqual(["a12"]);
	});
});

async function knowledgeFixture() {
	const root = await mkdtemp(join(tmpdir(), "rendering-knowledge-"));
	const service = createKnowledgeService({ rootDir: root });
	return {
		root,
		service,
		async close() {
			service.close();
			await rm(root, { recursive: true, force: true });
		},
	};
}

describe("knowledge service versions, publishing and retrieval", () => {
	it("keeps drafts out of search, publishes and supersedes versions, and rolls back", async () => {
		const fixture = await knowledgeFixture();
		try {
			const draft = await fixture.service.importDocument({
				name: "设计规范.md",
				bytes: textBytes(
					"# 东航设计规范\n\n## [A12] 异常列表\n大字版字号 16 px，行高 24 px。",
				),
				project: "flight",
				createdBy: "alice",
			});
			expect(draft.publishedVersion).toBeUndefined();
			expect(draft.latestVersion?.status).toBe("draft");
			expect(draft.entries).toHaveLength(1);
			expect(draft.entries[0]).toMatchObject({
				code: "A12",
				title: "异常列表",
				kind: "clause",
			});
			expect(
				(await fixture.service.search({ query: "异常列表" })).hits,
			).toEqual([]);
			expect(fixture.service.list()).toHaveLength(1);

			const published = fixture.service.publish(
				draft.versions[0]?.id ?? "missing",
			);
			expect(published.selectedVersionId).toBe(draft.versions[0]?.id);
			expect(published.publishedVersion?.status).toBe("published");
			expect(published.publishedVersion?.entries).toBe(1);
			expect(
				(await fixture.service.search({ query: "异常列表" })).hits[0],
			).toMatchObject({
				code: "A12",
				version: 1,
				project: "flight",
				sourceTitle: "东航设计规范",
				kind: "clause",
			});
			expect(
				(await fixture.service.search({ query: "异常列表", kind: "component" }))
					.hits,
			).toEqual([]);

			const second = await fixture.service.importDocument({
				sourceId: draft.id,
				name: "设计规范.md",
				bytes: textBytes(
					"# 东航设计规范\n\n## [A12] 异常列表\n大字版字号 18 px，行高 28 px。",
				),
				note: "A12 字号调整为 18 px",
				createdBy: "bob",
			});
			expect(second.selectedVersionId).toBe(second.versions[0]?.id);
			expect(second.latestVersion?.status).toBe("draft");
			expect(second.latestVersion?.note).toBe("A12 字号调整为 18 px");
			expect(
				(await fixture.service.search({ query: "异常列表" })).hits[0]?.content,
			).toContain("16 px");

			fixture.service.publish(second.versions[0]?.id ?? "missing");
			const afterPublish = await fixture.service.search({ query: "异常列表" });
			expect(afterPublish.hits[0]).toMatchObject({ version: 2 });
			expect(afterPublish.hits[0]?.content).toContain("18 px");
			const superseded = fixture.service.source(draft.id);
			expect(
				superseded?.versions.map((version) => [
					version.version,
					version.status,
				]),
			).toEqual([
				[2, "published"],
				[1, "superseded"],
			]);
			expect(
				fixture.service.source(draft.id, draft.versions[0]?.id)?.entries[0]
					?.content,
			).toContain("16 px");

			const rolledBack = fixture.service.publish(
				draft.versions[0]?.id ?? "missing",
			);
			expect(rolledBack.publishedVersion?.version).toBe(1);
			const afterRollback = await fixture.service.search({
				query: "异常列表",
			});
			expect(afterRollback.hits[0]).toMatchObject({ version: 1 });
			expect(afterRollback.hits[0]?.content).toContain("16 px");

			const files = await readdir(
				join(fixture.root, ".rendering/knowledge/files", draft.id),
			);
			expect(files).toHaveLength(2);
			const stored = await readFile(
				join(
					fixture.root,
					".rendering/knowledge/files",
					draft.id,
					files[0] ?? "",
				),
				"utf8",
			);
			expect(stored).toContain("A12");
		} finally {
			await fixture.close();
		}
	});

	it("scopes project visibility and freezes published versions in run snapshots", async () => {
		const fixture = await knowledgeFixture();
		try {
			const globalSource = await fixture.service.importDocument({
				name: "通用规范.md",
				bytes: textBytes("## G1 通用条款\n全局颜色规范。"),
				publish: true,
				createdBy: "admin",
			});
			const projectA = await fixture.service.importDocument({
				name: "机务规范.md",
				bytes: textBytes("## A12 异常列表\n机务旧版字号 16 px。"),
				project: "机务项目",
				publish: true,
				createdBy: "admin",
			});
			await fixture.service.importDocument({
				name: "地服规范.md",
				bytes: textBytes("## B7 地服条款\n地服专用字号 14 px。"),
				project: "地服项目",
				publish: true,
				createdBy: "admin",
			});

			const projectHits = await fixture.service.search({
				query: "字号",
				project: "机务项目",
				limit: 10,
			});
			expect(projectHits.hits.map((hit) => hit.code).sort()).toEqual(["A12"]);
			const globalHits = await fixture.service.search({
				query: "全局颜色",
				project: "地服项目",
			});
			expect(globalHits.hits.map((hit) => hit.code)).toEqual(["G1"]);
			const allHits = await fixture.service.search({
				query: "字号",
				limit: 10,
			});
			expect(allHits.hits.map((hit) => hit.code).sort()).toEqual(["A12", "B7"]);

			const snapshot = fixture.service.snapshot("机务项目");
			expect([...snapshot.versionIds].sort()).toEqual(
				[globalSource.versions[0]?.id, projectA.versions[0]?.id]
					.filter((id): id is string => id !== undefined)
					.sort(),
			);
			const frozen = fixture.service.query(snapshot, "机务项目");

			await fixture.service.importDocument({
				sourceId: projectA.id,
				name: "机务规范.md",
				bytes: textBytes(
					"## A12 异常列表\n机务新版字号 18 px，标记 v2unique。",
				),
				publish: true,
				createdBy: "admin",
			});
			const oldHits = await frozen.search({ query: "机务旧版字号" });
			expect(oldHits.hits).toHaveLength(1);
			expect(oldHits.hits[0]).toMatchObject({ version: 1, code: "A12" });
			expect(oldHits.hits[0]?.content).toContain("16 px");
			expect((await frozen.search({ query: "v2unique" })).hits).toEqual([]);

			const fresh = fixture.service.query(
				fixture.service.snapshot("机务项目"),
				"机务项目",
			);
			const newHits = await fresh.search({ query: "v2unique" });
			expect(newHits.hits[0]).toMatchObject({ version: 2 });
			expect(newHits.hits[0]?.content).toContain("18 px");

			const empty = fixture.service.snapshot(null);
			expect(empty.versionIds).toEqual([]);
			expect(
				(await fixture.service.query(empty, null).search({ query: "全局颜色" }))
					.hits,
			).toEqual([]);
		} finally {
			await fixture.close();
		}
	});

	it("assigns distinct versions under concurrent imports and rejects invalid input", async () => {
		const fixture = await knowledgeFixture();
		try {
			const first = await fixture.service.importDocument({
				name: "规范.md",
				bytes: textBytes("## A1 条款\n初始内容。"),
				createdBy: "alice",
			});
			const [second, third] = await Promise.all([
				fixture.service.importDocument({
					sourceId: first.id,
					name: "规范.md",
					bytes: textBytes("## A1 条款\n并发内容一。"),
					createdBy: "alice",
				}),
				fixture.service.importDocument({
					sourceId: first.id,
					name: "规范.md",
					bytes: textBytes("## A1 条款\n并发内容二。"),
					createdBy: "alice",
				}),
			]);
			const versions =
				fixture.service
					.source(first.id)
					?.versions.map((version) => version.version) ?? [];
			expect(versions).toEqual([3, 2, 1]);
			expect(second.selectedVersionId).not.toBe(third.selectedVersionId);
			const files = await readdir(
				join(fixture.root, ".rendering/knowledge/files", first.id),
			);
			expect(files).toHaveLength(3);

			await expect(
				fixture.service.importDocument({
					name: "bad.pdf",
					bytes: textBytes("%PDF-1.4 broken"),
					createdBy: "alice",
				}),
			).rejects.toMatchObject({
				status: 400,
				code: "INVALID_DOCUMENT",
			});
			await expect(
				fixture.service.importDocument({
					sourceId: "missing",
					name: "规范.md",
					bytes: textBytes("## A1 条款\n内容。"),
					createdBy: "alice",
				}),
			).rejects.toThrow("知识源不存在");
			await expect(
				fixture.service.importDocument({
					name: "规范.md",
					bytes: textBytes("## A1 条款\n内容。"),
					title: "长".repeat(201),
					createdBy: "alice",
				}),
			).rejects.toThrow("标题不能超过");
			await expect(
				fixture.service.importDocument({
					name: "规范.md",
					bytes: textBytes("## A1 条款\n内容。"),
					note: "长".repeat(501),
					createdBy: "alice",
				}),
			).rejects.toThrow("版本说明不能超过");
			await expect(
				fixture.service.search({ query: "   " }),
			).rejects.toMatchObject({ status: 400, code: "INVALID_QUERY" });
			expect(() => fixture.service.publish("missing")).toThrow(KnowledgeError);
			expect(() => fixture.service.source(first.id, "missing")).toThrow(
				"知识库版本不存在",
			);
		} finally {
			await fixture.close();
		}
	});
});

describe("knowledge_search agent tool", () => {
	function run(tool: ToolDefinition, input: unknown) {
		return tool.execute("call-1", input as never, undefined, undefined, {
			cwd: process.cwd(),
		} as never);
	}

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

	it("forwards the request and returns citable entries with code and version", async () => {
		const requests: unknown[] = [];
		const query: KnowledgeQuery = {
			async search(request) {
				requests.push(request);
				return { query: request.query, hits: [hit] };
			},
		};
		const tool = createKnowledgeTool(query);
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
			expect(content.text).toContain("引用时请使用条目编号与版本");
		}
		expect(result.details).toEqual({ query: "异常列表 字号", hits: [hit] });
	});

	it("explains an empty result and rejects invalid arguments", async () => {
		const query: KnowledgeQuery = {
			async search(request) {
				return { query: request.query, hits: [] };
			},
		};
		const tool = createKnowledgeTool(query);
		const empty = await run(tool, { query: "不存在的术语" });
		const content = empty.content[0];
		expect(content?.type).toBe("text");
		if (content?.type === "text") expect(content.text).toContain("未检索到");
		expect(empty.details).toEqual({ query: "不存在的术语", hits: [] });
		await expect(run(tool, { query: "   " })).rejects.toThrow(
			"knowledge_search 参数不正确",
		);
		await expect(run(tool, { query: "字号", limit: 20 })).rejects.toThrow(
			"knowledge_search 参数不正确",
		);
	});
});

describe("knowledge HTTP routes", () => {
	let root: string;
	let server: Awaited<ReturnType<typeof serve>>;
	const inheritedEnv = new Map<string, string | undefined>();
	const envNames = [
		"RENDERING_ADMIN_TOKEN",
		"RENDERING_SSO_HEADER",
		"RENDERING_SSO_ADMIN_HEADER",
		"RENDERING_SSO_ADMIN_VALUE",
		"RENDERING_SSO_SECRET",
		"RENDERING_TRUSTED_PROXIES",
	] as const;
	const values: Partial<FileConfig> = {
		models: [
			{
				alias: "test",
				provider: "test",
				baseUrl: "http://127.0.0.1:1/v1",
				api: "openai-completions",
				modelId: "test",
			},
		],
		experts: [
			{
				id: "designer",
				title: "设计师",
				brief: "界面设计",
				skills: [],
				mcp: [],
				model: "test",
			},
		],
	};

	beforeEach(async () => {
		inheritedEnv.clear();
		for (const name of envNames) {
			inheritedEnv.set(name, process.env[name]);
			delete process.env[name];
		}
		root = await mkdtemp(join(tmpdir(), "rendering-knowledge-http-"));
		for (const dir of [
			"config/design-systems/eastern",
			"config/design-templates/sample",
			"config/workflows",
		])
			await mkdir(join(root, dir), { recursive: true });
		await writeFile(
			join(root, "config/workflows/page.yaml"),
			"id: page\ntitle: 页面\nsteps:\n  - id: deliver\n    title: 交付\n    kind: deliver\n",
		);
		const config = await loadConfig({ cwd: root, root, values });
		server = await serve({ config, port: 0 });
	});

	afterEach(async () => {
		await server.close();
		await rm(root, { recursive: true, force: true });
		for (const name of envNames) {
			const original = inheritedEnv.get(name);
			if (original === undefined) delete process.env[name];
			else process.env[name] = original;
		}
	});

	async function api(
		path: string,
		init: RequestInit = {},
		token: string | undefined = server.token,
	) {
		const headers = new Headers(init.headers);
		if (token !== undefined) headers.set("Authorization", `Bearer ${token}`);
		if (init.body !== undefined && !headers.has("Content-Type"))
			headers.set("Content-Type", "application/json");
		return fetch(`${server.url}${path}`, { ...init, headers });
	}

	it("imports, publishes, lists and searches documents over HTTP", async () => {
		expect((await fetch(`${server.url}/knowledge`)).status).toBe(401);
		const initial = await api("/knowledge");
		expect(initial.status).toBe(200);
		expect(await initial.json()).toEqual({ sources: [] });

		const invalidEncoding = await api("/knowledge/import", {
			method: "POST",
			body: JSON.stringify({ name: "规范.md", content: "@@@" }),
		});
		expect(invalidEncoding.status).toBe(400);
		expect(await invalidEncoding.json()).toMatchObject({
			error: "文档编码无效",
		});

		const markdown = "## [A12] 异常列表\n大字版字号 18 px，行高 28 px。";
		const imported = await api("/knowledge/import", {
			method: "POST",
			body: JSON.stringify({
				name: "设计规范.md",
				content: Buffer.from(markdown).toString("base64"),
				title: "东航设计规范",
				project: "机务项目",
				note: "首版",
			}),
		});
		expect(imported.status).toBe(201);
		const detail = (await imported.json()) as {
			id: string;
			title: string;
			project: string;
			entries: { code: string; content: string }[];
			latestVersion: { id: string; status: string };
		};
		expect(detail).toMatchObject({
			title: "东航设计规范",
			project: "机务项目",
		});
		expect(detail.entries[0]?.code).toBe("A12");
		expect(detail.latestVersion.status).toBe("draft");

		expect(
			(await api("/knowledge/search?q=%E5%BC%82%E5%B8%B8%E5%88%97%E8%A1%A8"))
				.status,
		).toBe(200);
		const draftSearch = (await (
			await api(
				"/knowledge/search?q=%E5%BC%82%E5%B8%B8%E5%88%97%E8%A1%A8&project=%E6%9C%BA%E5%8A%A1%E9%A1%B9%E7%9B%AE",
			)
		).json()) as { hits: unknown[] };
		expect(draftSearch.hits).toEqual([]);

		const published = await api(
			`/knowledge/versions/${detail.latestVersion.id}/publish`,
			{ method: "POST", body: JSON.stringify({}) },
		);
		expect(published.status).toBe(200);
		expect(
			((await published.json()) as { publishedVersion: { status: string } })
				.publishedVersion.status,
		).toBe("published");

		const search = await api(
			"/knowledge/search?q=%E5%BC%82%E5%B8%B8%E5%88%97%E8%A1%A8&project=%E6%9C%BA%E5%8A%A1%E9%A1%B9%E7%9B%AE&kind=clause&limit=5",
		);
		expect(search.status).toBe(200);
		const hits = (await search.json()) as {
			hits: { code: string; version: number; project: string }[];
		};
		expect(hits.hits[0]).toMatchObject({
			code: "A12",
			version: 1,
			project: "机务项目",
		});

		expect((await api("/knowledge/search?q=x&kind=bad")).status).toBe(400);
		expect((await api("/knowledge/search?q=x&limit=11")).status).toBe(400);
		expect((await api("/knowledge/search?q=")).status).toBe(400);

		const listed = await api("/knowledge");
		const body = (await listed.json()) as {
			sources: { id: string; publishedVersion?: { version: number } }[];
		};
		expect(body.sources).toHaveLength(1);
		expect(body.sources[0]?.publishedVersion?.version).toBe(1);

		expect(
			(
				await api(
					`/knowledge/sources/${detail.id}?version=${detail.latestVersion.id}`,
				)
			).status,
		).toBe(200);
		expect((await api("/knowledge/sources/missing")).status).toBe(404);
	});

	it("allows only administrators to manage documents while any user can search", async () => {
		await server.close();
		process.env.RENDERING_SSO_HEADER = "x-auth-request-user";
		process.env.RENDERING_SSO_ADMIN_HEADER = "x-auth-request-groups";
		process.env.RENDERING_SSO_ADMIN_VALUE = "ux-admins";
		const config = await loadConfig({ cwd: root, root, values });
		server = await serve({ config, port: 0 });

		const adminHeaders = {
			"x-auth-request-user": "admin.user",
			"x-auth-request-groups": "ux-admins",
		};
		const memberHeaders = { "x-auth-request-user": "member.user" };

		expect((await fetch(`${server.url}/knowledge`)).status).toBe(401);
		expect(
			(await api("/knowledge", { headers: memberHeaders }, undefined)).status,
		).toBe(403);
		expect(
			(await api("/knowledge", { headers: adminHeaders }, undefined)).status,
		).toBe(200);

		const imported = await api(
			"/knowledge/import",
			{
				method: "POST",
				headers: adminHeaders,
				body: JSON.stringify({
					name: "规范.md",
					content: Buffer.from("## A1 条款\n全局规范。").toString("base64"),
					publish: true,
				}),
			},
			undefined,
		);
		expect(imported.status).toBe(201);

		expect(
			(
				await api(
					"/knowledge/import",
					{
						method: "POST",
						headers: memberHeaders,
						body: JSON.stringify({
							name: "a.md",
							content: Buffer.from("## A1 条款\n内容。").toString("base64"),
						}),
					},
					undefined,
				)
			).status,
		).toBe(403);
		expect(
			(
				await api(
					"/knowledge/versions/x/publish",
					{
						method: "POST",
						headers: memberHeaders,
						body: JSON.stringify({}),
					},
					undefined,
				)
			).status,
		).toBe(403);
		expect(
			(await api("/knowledge/sources/x", { headers: memberHeaders }, undefined))
				.status,
		).toBe(403);

		expect(
			(
				await api(
					"/knowledge/search?q=x",
					{ headers: memberHeaders },
					undefined,
				)
			).status,
		).toBe(400);
		const search = await api(
			"/knowledge/search?q=%E5%85%A8%E5%B1%80%E8%A7%84%E8%8C%83&project=default",
			{ headers: memberHeaders },
			undefined,
		);
		expect(search.status).toBe(200);
		expect(((await search.json()) as { hits: unknown[] }).hits).toHaveLength(1);
	});
});

describe("knowledge injection into runs", () => {
	it("shows the frozen published knowledge to the expert even if a new version is published mid-run", async () => {
		const root = await mkdtemp(join(tmpdir(), "rendering-knowledge-run-"));
		await cp(
			join(workspaceRoot(), "config/workflows/documents.yaml"),
			join(root, "config/workflows/documents.yaml"),
		);
		const seed = createKnowledgeService({ rootDir: root });
		const imported = await seed.importDocument({
			name: "设计规范.md",
			bytes: textBytes("## [A12] 异常列表\n机务旧版字号 16 px。"),
			project: "docs",
			publish: true,
			createdBy: "default",
		});
		seed.close();

		let started!: () => void;
		const startedPromise = new Promise<void>((resolve) => {
			started = resolve;
		});
		let release!: () => void;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		let observed: KnowledgeSearchResult | undefined;
		const requests: AgentRequest[] = [];
		const config: RenderingConfig = {
			rootDir: root,
			agentDir: join(root, "agent"),
			databasePath: join(root, "history.sqlite"),
			workspaceRoot: join(root, "projects"),
			outDir: join(root, "out"),
			workflowDir: join(root, "config/workflows"),
			workflow: "page",
			skillRoots: [],
			skillPolicy: { namespace: "", publisher: "", ontologyFile: "" },
			experts: [
				{
					id: "ux",
					title: "文档专家",
					brief: "将需求整理为可验收的文档。",
					skills: [],
					mcp: [],
				},
			],
			models: [],
			rules: [],
			keepWorkspace: true,
			maxRepairRounds: 0,
			theme: "brand-blue",
			fontScale: "md",
			themeMode: "light",
			designSystem: "",
			target: "static-html",
			browserConcurrency: 1,
			maxConcurrentRuns: 0,
			timeoutMs: 0,
			runtime: {
				id: "controlled-knowledge",
				async *run(request) {
					requests.push(request);
					if (request.knowledge === undefined)
						throw new Error("run knowledge query missing");
					started();
					await gate;
					observed = await request.knowledge.search({ query: "字号" });
					const text =
						"# 运行异常看板需求文档\n\n## 背景与目标\n减少值班负责人处理异常的时间。\n\n## 使用者与场景\n普通成员查看异常，值班负责人修改处理状态。\n\n## 用户故事\n- US-01 作为值班负责人，我希望标记异常为已处理，以便跟踪进度。\n\n## 功能需求\n列表展示异常等级并按等级排序，选中记录后显示详情。\n\n## 业务规则\n只有值班负责人可以修改处理状态，普通成员只读。\n\n## 验收标准\n- AC-01 操作条件：以普通成员登录；动作：尝试修改状态；预期结果：操作不可用，仅可查看。\n\n## 待确认项\n- 异常等级的具体枚举值待业务负责人确认。\n\n## 来源与依据\n- 本轮用户输入。\n";
					yield { type: "delta", text };
					yield { type: "end", text };
				},
			},
		};
		const store = new SqliteRunStore(openDatabase(config.databasePath));
		const app = await createRendering({ config, store });
		try {
			const run = app.run("整理运行异常看板的业务需求", {
				project: "docs",
				task: { taskType: "requirements", conversation: "new" },
			});
			const drain = (async () => {
				for await (const _event of run.events) {
					// Drain the stream so the run can finish.
				}
			})();
			await startedPromise;
			const writer = createKnowledgeService({ rootDir: root });
			try {
				await writer.importDocument({
					sourceId: imported.id,
					name: "设计规范.md",
					bytes: textBytes("## [A12] 异常列表\n机务新版字号 18 px。"),
					publish: true,
					createdBy: "default",
				});
			} finally {
				writer.close();
			}
			release();
			await run.result;
			await drain;
			expect(requests).toHaveLength(1);
			expect(observed?.hits).toHaveLength(1);
			expect(observed?.hits[0]).toMatchObject({ code: "A12", version: 1 });
			expect(observed?.hits[0]?.content).toContain("16 px");
		} finally {
			await app.close();
			await rm(root, { recursive: true, force: true });
		}
	});
});
