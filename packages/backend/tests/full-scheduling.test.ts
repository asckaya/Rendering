import { describe, expect, it } from "bun:test";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentRequest } from "../src/core/agents/agent-runtime.ts";
import type { RenderingConfig } from "../src/core/config/spec.ts";
import { openDatabase } from "../src/core/run/database.ts";
import type { RenderingEvent } from "../src/core/run/event-bus.ts";
import { SqliteRunStore } from "../src/core/run/sqlite-run-store.ts";
import { createRendering } from "../src/services/rendering-service.ts";
import { workspaceRoot } from "../src/workspace-root.ts";
import { TEST_EXPERTS } from "./fixtures/experts.ts";

describe("complete configured scheduling and continuation", () => {
	it("joins real parallel preparation, reschedules a visual amendment, accepts delivery and continues without repeating designers", {
		timeout: 120_000,
	}, async () => {
		const root = await mkdtemp(join(tmpdir(), "full-scheduler-"));
		await mkdir(join(root, "config/workflows"), { recursive: true });
		await mkdir(join(root, "config/design-systems/eastern"), {
			recursive: true,
		});
		await cp(
			join(workspaceRoot(), "config/workflows/page.yaml"),
			join(root, "config/workflows/page.yaml"),
		);
		const calls: AgentRequest[] = [];
		let preparationStarted = 0;
		let release: () => void = () => {};
		const barrier = new Promise<void>((resolve) => {
			release = resolve;
		});
		const page = (exportButton: boolean) =>
			`<!doctype html><html lang="zh-CN"><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>预算工作台</title></head><body><main data-ui-id="budget"><h1>预算总览</h1><p>审批记录、部门预算与执行情况</p><section><h2>部门预算</h2><table><thead><tr><th>部门</th><th>年度预算</th><th>已执行金额</th><th>可用余额</th><th>执行情况</th></tr></thead><tbody><tr><td>财务管理部</td><td>1,200万元</td><td>680万元</td><td>520万元</td><td>正常执行，按季度跟踪费用与预算差异</td></tr><tr><td>客户服务部</td><td>800万元</td><td>490万元</td><td>310万元</td><td>关注服务保障支出，未超年度额度</td></tr></tbody></table></section><section><h2>审批记录</h2><p>季度预算调整申请，申请部门为财务管理部，申请金额50万元，当前状态为待负责人审批。</p><p>客户服务培训费用申请，申请部门为客户服务部，申请金额20万元，当前状态为已通过。</p><p>以上金额、部门和审批状态均为模拟数据，用于演示预算查询、执行分析和审批记录浏览，不连接真实业务接口。</p></section>${exportButton ? '<button data-ui-id="export">导出</button>' : ""}</main></body></html>`;
		const config: RenderingConfig = {
			rootDir: root,
			agentDir: join(root, "agent"),
			databasePath: join(root, "history.sqlite"),
			workspaceRoot: join(root, "projects"),
			outDir: join(root, "out"),
			workflowDir: join(root, "config/workflows"),
			workflow: "page",
			skillRoots: [],
			skillPolicy: {
				namespace: "ceair",
				publisher: "rendering-ceair",
				ontologyFile: "ceair.yaml",
			},
			experts: TEST_EXPERTS.map((expert) => ({ ...expert, skills: [] })),
			models: [],
			rules: [],
			keepWorkspace: true,
			maxRepairRounds: 1,
			theme: "brand-blue",
			fontScale: "md",
			themeMode: "light",
			designSystem: "eastern",
			target: "static-html",
			browserConcurrency: 1,
			maxConcurrentRuns: 0,
			// This fixture drives the full scheduler with real checks; 10s left no headroom.
			timeoutMs: 90_000,
			runtime: {
				id: "controlled-integration",
				async *run(request) {
					calls.push(request);
					let text: string;
					if (request.role === "router") {
						const mode = request.prompt.includes("只检查品牌")
							? "inspect"
							: request.prompt.includes("增加导出按钮")
								? "modify"
								: "create";
						text = JSON.stringify({
							kind: "page",
							mode,
							stages:
								mode === "create"
									? ["business", "brand", "ux", "ui", "implement", "review"]
									: mode === "modify"
										? ["implement", "review", "refine"]
										: ["review"],
							reason: "受控任务计划",
						});
					} else if (
						request.readOnly &&
						(request.role === "ux" || request.role === "ui")
					) {
						preparationStarted++;
						if (preparationStarted === 2) release();
						await barrier;
						text =
							request.role === "ux"
								? "# 业务\n预算、部门、执行情况、审批记录；模拟数据口径待企业确认"
								: "# 品牌\n只引用本轮提供的视觉资料";
					} else if (request.role === "ux")
						text = "# 结构\n预算总览、部门预算、执行情况与审批记录";
					else if (request.role === "ui")
						text = "# 视觉\n明亮、清晰、使用统一字体和品牌令牌";
					else if (request.role === "page-checker")
						text = JSON.stringify({ findings: [] });
					else {
						if (!request.cwd) throw new Error("实现专家缺少任务工作区");
						const brief = await readFile(join(request.cwd, "brief.md"), "utf8");
						text = page(brief.includes("增加导出按钮"));
						await mkdir(join(request.cwd, "dist"), { recursive: true });
						await writeFile(join(request.cwd, "dist/index.html"), text);
					}
					yield { type: "delta", text };
					yield { type: "end", text };
				},
			},
		};
		const store = new SqliteRunStore(openDatabase(config.databasePath));
		const app = await createRendering({ config, store });
		try {
			const execute = async (input: string, amend = false) => {
				const run = app.run(input, { project: "finance" });
				const events: RenderingEvent[] = [];
				let changed = false;
				let repaired = false;
				const drain = (async () => {
					for await (const event of run.events) {
						events.push(event);
						if (event.type !== "question:asked") continue;
						const delivery = event.formId.startsWith("delivery-approval");
						let answers: Record<string, string> = {
							decision: delivery ? "确认交付" : "确认",
						};
						if (amend && !changed && !delivery) {
							changed = true;
							answers = {
								decision: "修改方案",
								scope: "视觉",
								notes: "更轻盈，保留原有四个模块",
							};
						}
						if (amend && delivery && !repaired) {
							repaired = true;
							answers = { decision: "继续修复" };
						}
						if (delivery) {
							const draft = await app.artifacts.runManifest(run.id);
							expect(draft.available).toBe(true);
							expect(draft.draft).toBe(true);
							expect(
								(await app.artifacts.readRun(run.id, "page.html")).toString(),
							).toContain("预算总览");
							expect(store.get(run.id)?.status).toBe("paused");
						}
						expect(app.answer(run.id, answers, event.formId)).toBe(true);
					}
				})();
				const outcome = await run.result;
				await drain;
				return { outcome, events };
			};
			const first = await execute(
				"生成预算总览、部门预算、执行情况和审批记录",
				true,
			);
			expect(preparationStarted).toBe(2);
			const acceptanceForms = first.events.flatMap((event) =>
				event.type === "question:asked" &&
				event.formId.startsWith("delivery-approval")
					? [event.formId]
					: [],
			);
			expect(acceptanceForms).toHaveLength(2);
			expect(new Set(acceptanceForms).size).toBe(2);
			expect(
				first.events.some((event) => event.type === "run:rescheduled"),
			).toBe(true);
			expect(
				first.events.filter(
					(event) => event.type === "step:start" && event.step === "ux",
				),
			).toHaveLength(1);
			expect(
				first.events.filter(
					(event) => event.type === "step:start" && event.step === "ui",
				),
			).toHaveLength(2);
			const rescheduledAt = first.events.findLastIndex(
				(event) => event.type === "run:rescheduled",
			);
			expect(
				first.events.findIndex(
					(event, index) =>
						index > rescheduledAt &&
						event.type === "step:start" &&
						event.step === "refine",
				),
			).toBeGreaterThan(rescheduledAt);
			expect(
				calls.find((call) => call.role === "page-designer")?.prompt,
			).toContain("更轻盈");
			const second = await execute("在刚才页面增加导出按钮");
			expect(
				second.events.filter(
					(event) =>
						event.type === "step:start" &&
						["ux", "ui", "business", "brand"].includes(event.step),
				),
			).toEqual([]);
			expect(second.outcome.result.state.html).toContain("导出");
			expect(second.outcome.result.state.html).toContain("审批记录");
			expect(
				await readFile(
					join(
						root,
						".rendering/runs",
						first.outcome.id,
						"artifacts/page.html",
					),
					"utf8",
				),
			).not.toContain("导出");
			const implementations = calls.filter(
				(call) => call.role === "page-designer",
			).length;
			const third = await execute("只检查品牌，不修改网页");
			expect(
				third.events.filter(
					(event) =>
						event.type === "step:start" &&
						["install", "build", "scaffold", "implement", "refine"].includes(
							event.step,
						),
				),
			).toEqual([]);
			expect(
				calls.filter((call) => call.role === "page-designer"),
			).toHaveLength(implementations);
			expect(third.outcome.result.state.html).toBe(
				second.outcome.result.state.html,
			);
			expect(
				(await app.load(third.outcome.id))?.conversation?.turns,
			).toHaveLength(3);
		} finally {
			await app.close();
			await rm(root, { recursive: true, force: true });
		}
	});
});
