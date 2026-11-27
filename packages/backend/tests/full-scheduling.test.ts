import { cp, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { AgentRequest } from "../src/core/agents/agent-runtime";
import { DEFAULT_EXPERTS } from "../src/core/config/expert-config";
import type { RenderingConfig } from "../src/core/config/spec";
import { openDatabase } from "../src/core/run/database";
import type { RenderingEvent } from "../src/core/run/event-bus";
import { SqliteRunStore } from "../src/core/run/sqlite-run-store";
import { createRendering } from "../src/services/rendering-service";
import { workspaceRoot } from "../src/workspace-root";

describe("complete configured scheduling and continuation", () => {
	it("joins real parallel preparation, reschedules a visual amendment, accepts delivery and continues without repeating designers", async () => {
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
			`<!doctype html><html lang="zh-CN"><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>预算工作台</title></head><body><main data-ui-id="budget"><h1>预算总览</h1><p>审批记录、部门预算与执行情况</p>${exportButton ? '<button data-ui-id="export">导出</button>' : ""}</main></body></html>`;
		const config: RenderingConfig = {
			rootDir: root,
			agentDir: join(root, "agent"),
			databasePath: join(root, "history.sqlite"),
			workspaceRoot: join(root, "projects"),
			outDir: join(root, "out"),
			workflowDir: join(root, "config/workflows"),
			workflow: "page",
			skillRoots: [],
			experts: DEFAULT_EXPERTS.map((expert) => ({ ...expert, skills: [] })),
			models: [],
			rules: [],
			keepWorkspace: true,
			maxRepairRounds: 1,
			theme: "brand-blue",
			fontScale: "md",
			themeMode: "light",
			designSystem: "eastern",
			target: "static-html",
			timeoutMs: 10000,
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
									? [
											"business",
											"brand",
											"ux",
											"ui",
											"implement",
											"review",
											"refine",
										]
									: mode === "modify"
										? ["implement", "review", "refine"]
										: ["review"],
							reason: "受控任务计划",
						});
					} else if (
						request.prompt.includes("输出简洁业务交接") ||
						request.prompt.includes("核对本轮品牌规范")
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
					else text = page(request.prompt.includes("增加导出按钮"));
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
