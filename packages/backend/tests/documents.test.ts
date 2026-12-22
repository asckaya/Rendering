import { describe, expect, it } from "bun:test";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import type { AgentRequest } from "../src/core/agents/agent-runtime.ts";
import type { RenderingConfig } from "../src/core/config/spec.ts";
import type { TaskOptions } from "../src/core/config/task-options.ts";
import {
	docxMarkdown,
	outlineFromDocx,
	outlineFromMarkdown,
	renderOutlineMarkdown,
} from "../src/core/documents/outline.ts";
import {
	buildPptx,
	DEFAULT_PPT_TEMPLATE,
	loadPptTemplate,
} from "../src/core/documents/pptx.ts";
import { openDatabase } from "../src/core/run/database.ts";
import { SqliteRunStore } from "../src/core/run/sqlite-run-store.ts";
import { createRendering } from "../src/services/rendering-service.ts";
import { saveTaskAttachment } from "../src/services/task-attachments.ts";
import { workspaceRoot } from "../src/workspace-root.ts";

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

describe("Word / Markdown outline parsing", () => {
	it("extracts headings and bullets from DOCX styles", () => {
		const bytes = docxBytes([
			{ style: "Title", text: "运行异常看板方案" },
			{ style: "Subtitle", text: "UX 数字员工文档转换示例" },
			{ style: "Heading1", text: "背景与目标" },
			{ text: "减少值班负责人处理异常的时间" },
			{ style: "Heading2", text: "权限要求" },
			{ text: "普通成员只能查看异常" },
			{ text: "值班负责人可以修改处理状态" },
		]);
		expect(docxMarkdown(bytes)).toContain("# 运行异常看板方案");
		const deck = outlineFromDocx(bytes, "fallback");
		expect(deck.title).toBe("运行异常看板方案");
		expect(deck.subtitle).toBe("UX 数字员工文档转换示例");
		expect(deck.slides).toEqual([
			{ title: "背景与目标", bullets: ["减少值班负责人处理异常的时间"] },
			{
				title: "权限要求",
				bullets: ["普通成员只能查看异常", "值班负责人可以修改处理状态"],
			},
		]);
	});

	it("rejects a non-docx archive or a document without content", () => {
		expect(() => outlineFromDocx(strToU8("not-a-zip"), "标题")).toThrow(
			"Word 文档",
		);
		expect(() => outlineFromDocx(docxBytes([{ text: "   " }]), "标题")).toThrow(
			"可提取的文字",
		);
	});

	it("parses a Markdown outline with title, slide headings and bullets", () => {
		const deck = outlineFromMarkdown(
			"# 竞品分析\n\n一句话结论\n\n## 结论\n\n- 第一点\n- 第二点\n\n## 建议\n\n- 先做 A\n",
			"fallback",
		);
		expect(deck.title).toBe("竞品分析");
		expect(deck.subtitle).toBe("一句话结论");
		expect(deck.slides).toEqual([
			{ title: "结论", bullets: ["第一点", "第二点"] },
			{ title: "建议", bullets: ["先做 A"] },
		]);
		expect(renderOutlineMarkdown(deck)).toContain("## 结论");
	});
});

describe("editable PPTX generation", () => {
	it("creates an OOXML package with editable text, template colors and one slide per outline heading", async () => {
		const deck = {
			title: "运行异常看板 <示例>",
			subtitle: "数字员工生成 & 可编辑",
			slides: [
				{ title: "背景", bullets: ["减少处理时间", "权限按角色区分"] },
				{ title: "结论", bullets: ["输出可编辑文本与形状"] },
			],
			source: "单元测试",
		};
		const bytes = buildPptx(deck, DEFAULT_PPT_TEMPLATE);
		expect(bytes[0]).toBe(0x50);
		expect(bytes[1]).toBe(0x4b);
		const files = unzipSync(bytes);
		const xml = (name: string) => {
			const entry = files[name];
			if (entry === undefined) throw new Error(`missing OOXML entry: ${name}`);
			return strFromU8(entry);
		};
		expect(Object.keys(files)).toEqual(
			expect.arrayContaining([
				"[Content_Types].xml",
				"_rels/.rels",
				"ppt/presentation.xml",
				"ppt/theme/theme1.xml",
				"ppt/slides/slide1.xml",
				"ppt/slides/slide2.xml",
				"ppt/slides/slide3.xml",
			]),
		);
		expect(
			Object.keys(files).filter((name) =>
				/^ppt\/slides\/slide\d+\.xml$/u.test(name),
			),
		).toHaveLength(3);
		expect(xml("ppt/presentation.xml")).toContain(
			'<p:sldId id="258" r:id="rId4"/>',
		);
		const slide1 = xml("ppt/slides/slide1.xml");
		expect(slide1).toContain("运行异常看板 &lt;示例&gt;");
		expect(slide1).toContain("数字员工生成 &amp; 可编辑");
		const slide2 = xml("ppt/slides/slide2.xml");
		expect(slide2).toContain("减少处理时间");
		expect(slide2).toContain('typeface="Microsoft YaHei"');
		expect(xml("ppt/theme/theme1.xml")).toContain('val="0B318F"');
		expect(xml("[Content_Types].xml")).toContain(
			'PartName="/ppt/slides/slide3.xml"',
		);
	});

	it("loads a template manifest and falls back to built-in eastern colors when absent", async () => {
		const root = await mkdtemp(join(tmpdir(), "ppt-template-"));
		try {
			await expect(loadPptTemplate(root, "eastern")).resolves.toMatchObject({
				id: "eastern",
				colors: { primary: "#0b318f" },
			});
			const path = join(root, "config/ppt-templates");
			await cp(join(workspaceRoot(), "config/ppt-templates"), path, {
				recursive: true,
			});
			const loaded = await loadPptTemplate(root, "eastern");
			expect(loaded.name).toBe("东航模板");
			await writeFile(join(path, "bad.json"), JSON.stringify({ id: "bad" }));
			await expect(loadPptTemplate(root, "bad")).rejects.toThrow(
				"PPT 模板配置无效",
			);
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});
});

async function docsFixture(responder: (request: AgentRequest) => string) {
	const root = await mkdtemp(join(tmpdir(), "rendering-documents-"));
	await cp(
		join(workspaceRoot(), "config/workflows/documents.yaml"),
		join(root, "config/workflows/documents.yaml"),
	);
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
			id: "controlled-documents",
			async *run(request) {
				requests.push(request);
				const text = responder(request);
				yield { type: "delta", text };
				yield { type: "end", text };
			},
		},
	};
	const store = new SqliteRunStore(openDatabase(config.databasePath));
	const app = await createRendering({ config, store });
	return {
		root,
		config,
		app,
		store,
		requests,
		async close() {
			await app.close();
			await rm(root, { recursive: true, force: true });
		},
	};
}

async function runToCompletion(
	app: Awaited<ReturnType<typeof createRendering>>,
	input: string,
	task: TaskOptions,
) {
	const run = app.run(input, { project: "docs", task });
	const events: unknown[] = [];
	const drain = (async () => {
		for await (const event of run.events) events.push(event);
	})();
	const outcome = await run.result;
	await drain;
	return { outcome, events };
}

describe("documents task workflow", () => {
	it("routes a requirements task to documents workflow and produces a checked PRD", async () => {
		const fixture = await docsFixture(
			() =>
				"# 运行异常看板需求文档\n\n## 背景与目标\n减少值班负责人处理异常的时间。\n\n## 使用者与场景\n普通成员查看异常，值班负责人修改处理状态。\n\n## 用户故事\n- US-01 作为值班负责人，我希望标记异常为已处理，以便跟踪进度。\n\n## 功能需求\n列表展示异常等级并按等级排序，选中记录后显示详情。\n\n## 业务规则\n只有值班负责人可以修改处理状态，普通成员只读。\n\n## 验收标准\n- AC-01 操作条件：以普通成员登录；动作：尝试修改状态；预期结果：操作不可用，仅可查看。\n- AC-02 操作条件：以值班负责人登录；动作：提交处理结果；预期结果：列表与详情同步更新。\n\n## 待确认项\n- 异常等级的具体枚举值待业务负责人确认。\n\n## 来源与依据\n- 本轮用户输入。\n",
		);
		try {
			const { outcome, events } = await runToCompletion(
				fixture.app,
				"整理运行异常看板的业务需求",
				{
					taskType: "requirements",
					conversation: "new",
				},
			);
			expect(fixture.store.get(outcome.id)?.workflow).toBe("documents");
			expect(fixture.requests).toHaveLength(1);
			expect(fixture.requests[0]?.prompt).toContain("运行异常看板");
			const manifest = await fixture.app.artifacts.runManifest(outcome.id);
			expect(manifest.artifacts.map((item) => item.name)).toEqual(
				expect.arrayContaining(["prd.md", "report.md"]),
			);
			const prd = await fixture.app.artifacts.readRun(outcome.id, "prd.md");
			expect(prd.toString("utf8")).toContain("US-01");
			expect(prd.toString("utf8")).toContain("AC-02");
			expect(outcome.result.state.report?.summary.fail).toBe(0);
			expect(
				events.some(
					(event) =>
						typeof event === "object" &&
						event !== null &&
						"type" in event &&
						event.type === "run:done",
				),
			).toBe(true);
		} finally {
			await fixture.close();
		}
	});

	it("turns a competitive analysis JSON result into a report, JSON and editable PPT", async () => {
		const fixture = await docsFixture(() =>
			JSON.stringify({
				title: "官网机票查询竞品分析",
				summary: "日历展示最低价能减少重复查询，但必须保留已有乘机人信息。",
				items: [
					{
						product: "参考产品 A",
						practice: "日历日期下方展示最低票价",
						verdict: "adopt",
						reason: "方便比较相邻日期价格",
						priority: "high",
						applicable: "可公开票价的航线与日期",
						source: "用户提供参考",
					},
					{
						product: "参考产品 B",
						practice: "切换月份重置整个查询表单",
						verdict: "reject",
						reason: "会清空已填写的乘机人，不符合保留查询条件要求",
						priority: "medium",
						applicable: "不适用",
						source: "用户提供参考",
					},
				],
				pending: ["活动页是否只开放暑期日期待确认"],
			}),
		);
		try {
			const { outcome } = await runToCompletion(
				fixture.app,
				"做一份官网机票查询的竞品分析",
				{
					taskType: "competitive",
					conversation: "new",
				},
			);
			expect(fixture.store.get(outcome.id)?.workflow).toBe("documents");
			const manifest = await fixture.app.artifacts.runManifest(outcome.id);
			const byName = new Map(
				manifest.artifacts.map((item) => [item.name, item]),
			);
			expect(byName.get("competitive-analysis.pptx")?.kind).toBe("pptx");
			expect(byName.get("competitive-analysis.pptx")?.mime).toContain(
				"presentationml.presentation",
			);
			const md = (
				await fixture.app.artifacts.readRun(
					outcome.id,
					"competitive-analysis.md",
				)
			).toString("utf8");
			expect(md).toContain("可借鉴");
			expect(md).toContain("不适用");
			expect(md).toContain("高");
			const pptx = await fixture.app.artifacts.readRun(
				outcome.id,
				"competitive-analysis.pptx",
			);
			const files = unzipSync(new Uint8Array(pptx));
			expect(files["ppt/presentation.xml"]).toBeDefined();
			expect(files["ppt/slides/slide2.xml"]).toBeDefined();
			expect(outcome.result.state.report?.summary.fail).toBe(0);
			expect(outcome.result.state.report?.summary.warn).toBeGreaterThanOrEqual(
				1,
			);
		} finally {
			await fixture.close();
		}
	});

	it("converts an uploaded Word document to editable PPT without calling a model", async () => {
		const fixture = await docsFixture(() => {
			throw new Error("Word conversion should not call the model");
		});
		try {
			const bytes = Buffer.from(
				docxBytes([
					{ style: "Title", text: "运行异常看板" },
					{ style: "Subtitle", text: "值班处理流程说明" },
					{ style: "Heading1", text: "角色与权限" },
					{ text: "普通成员只能查看异常" },
					{ text: "值班负责人可以修改处理状态" },
					{ style: "Heading1", text: "处理步骤" },
					{ text: "选中异常记录查看详情" },
					{ text: "提交处理结果后列表与详情同步更新" },
				]),
			);
			const attachment = await saveTaskAttachment(fixture.root, "default", {
				name: "看板方案.docx",
				content: bytes.toString("base64"),
			});
			const { outcome, events } = await runToCompletion(
				fixture.app,
				"把附件 Word 文档按东航模板转成可编辑 PPT",
				{
					taskType: "document",
					conversation: "new",
					attachmentIds: [attachment.id],
				},
			);
			expect(fixture.requests).toHaveLength(0);
			expect(
				events.some(
					(event) =>
						typeof event === "object" &&
						event !== null &&
						"type" in event &&
						event.type === "step:skip" &&
						"step" in event &&
						event.step === "generate",
				),
			).toBe(true);
			const manifest = await fixture.app.artifacts.runManifest(outcome.id);
			expect(manifest.artifacts.map((item) => item.name)).toEqual(
				expect.arrayContaining(["outline.md", "deck.pptx", "report.md"]),
			);
			const outline = (
				await fixture.app.artifacts.readRun(outcome.id, "outline.md")
			).toString("utf8");
			expect(outline).toContain("# 运行异常看板");
			expect(outline).toContain("## 角色与权限");
			expect(outline).toContain("- 普通成员只能查看异常");
			const pptx = await fixture.app.artifacts.readRun(outcome.id, "deck.pptx");
			const files = unzipSync(new Uint8Array(pptx));
			expect(files["ppt/slides/slide1.xml"]).toBeDefined();
			expect(files["ppt/slides/slide3.xml"]).toBeDefined();
			expect(outcome.result.state.report?.summary.fail).toBe(0);
			const stored = await readFile(
				join(
					fixture.root,
					".rendering/runs",
					outcome.id,
					"artifacts/outline.md",
				),
				"utf8",
			);
			expect(stored).toContain("处理步骤");
		} finally {
			await fixture.close();
		}
	});
});
