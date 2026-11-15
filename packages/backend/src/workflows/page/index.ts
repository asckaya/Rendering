import { existsSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { runBrowserChecks } from "../../core/browser-checks.ts";
import { runChecks } from "../../core/checks.ts";
import {
	converge,
	critiqueFindings,
	DEFAULT_CRITIQUE,
	PANEL_ROLES,
	panelPrompt,
	parseVerdict,
} from "../../core/critique.ts";
import { importDesignTokens } from "../../core/design-source.ts";
import {
	type DesignSystem,
	loadDesignSystem,
} from "../../core/design-system.ts";
import {
	resolveTheme,
	scaleFonts,
	type Tokens,
} from "../../core/design-tokens.ts";
import { ExternalServiceError } from "../../core/errors.ts";
import { run } from "../../core/exec.ts";
import {
	resolveDesignProvider,
	resolveUiKit,
} from "../../core/integrations/index.ts";
import {
	appendNote,
	appendProgress,
	openLedger,
	updateTask,
} from "../../core/ledger.ts";
import {
	resolveOrchestrator,
	type TaskContext,
} from "../../core/orchestrator.ts";
import { drift, fingerprint, splitPrompt } from "../../core/prompt-cache.ts";
import { composeDesignerPrompt } from "../../core/prompts/designer.ts";
import { parseQuestionForm, renderAnswers } from "../../core/questions.ts";
import { buildReport } from "../../core/report.ts";
import { stringRule } from "../../core/rule-resolver.ts";
import { scaffold } from "../../core/scaffold.ts";
import { entryOf, resolveTarget } from "../../core/target.ts";
import {
	type DesignTemplate,
	loadTemplate,
	loadTemplates,
	materializeExample,
	pickTemplate,
} from "../../core/templates.ts";
import { anchorChecks } from "../../core/ui-map.ts";
import { defineWorkflow, type Workflow } from "../../core/workflow.ts";
import type { Step } from "../../core/workflow-step.ts";
import { step } from "../../core/workflow-step.ts";
import { FILES, readIfExists, writeBrief } from "../../core/workspace-files.ts";
import { consume, WRITE_TOOLS } from "./agent.ts";
import { buildArtifacts, renderConflicts } from "./artifacts.ts";
import { pageChecks } from "./checks.ts";
import { composePage } from "./compose.ts";
import {
	deliveryRules,
	emptyDesignSource,
	pointerPrompt,
} from "./design-source.ts";
/** Tools that read, write and execute: experts inspect the ground truth instead of trusting prompt prose. */
import { classifyPrompt, parseTaskKind } from "./prompts.ts";
import { refine } from "./refine.ts";
import { createRoleRequests } from "./role-requests.ts";
import { initialPageState, type PageState } from "./state.ts";

export type { PageWorkflowOptions } from "./options.ts";
export type { PageState } from "./state.ts";

import type { PageWorkflowOptions } from "./options.ts";

/**
 * Page generation workflow: classify → assemble → experts in parallel → compose → checks → deliver.
 *
 * Depends only on the AgentRuntime port, not on a specific harness.
 */
export function pageWorkflow(
	options: PageWorkflowOptions,
): Workflow<PageState> {
	const agents = createRoleRequests(options);
	const designerRole = agents.designer;
	const reviewerRole = agents.reviewer;
	const theme = resolveTheme(options.theme ?? "brand-blue");
	let tokens: Tokens = scaleFonts(theme.tokens, options.fontScale ?? "md");
	const target = resolveTarget(options.target ?? "static-html");

	// Design systems and templates come from directories, not from hard-coded brand language.
	const designSystemRoot = options.designSystemRoot ?? "design-systems";
	const templateRoot = options.templateRoot ?? "design-templates";

	let designSystemPromise: Promise<DesignSystem | undefined> | undefined;
	let designSystemCache: DesignSystem | undefined;
	const designSystemOf = async (): Promise<DesignSystem | undefined> => {
		designSystemPromise ??= loadDesignSystem(
			designSystemRoot,
			options.designSystem ?? "eastern",
		);
		designSystemCache = await designSystemPromise;
		return designSystemCache;
	};

	let templatePromise: Promise<DesignTemplate | undefined> | undefined;
	const templateOf = async (
		input: string,
	): Promise<DesignTemplate | undefined> => {
		if (options.template !== undefined) {
			templatePromise ??= loadTemplate(templateRoot, options.template);
			return templatePromise;
		}
		const all = await loadTemplates(templateRoot);
		return pickTemplate(all, input);
	};
	// With an external design source the design experts step aside, so checks and repairs skip them too.
	const ownerRoles = [...agents.advisors, designerRole];

	const checks = pageChecks(ownerRoles, target.id !== "static-html", {
		designer: designerRole,
		advisors: agents.advisors,
	}).filter((check) => target.checks.includes(check.id));

	// The orchestration file decides which steps actually run and in what order.
	const enabled = (id: string) => {
		if (options.spec === undefined) return true;
		const found = options.spec.steps.find((item) => item.id === id);
		return found?.enabled === true;
	};
	const orderOf = (id: string) => {
		if (options.spec === undefined) return 0;
		const index = options.spec.steps.findIndex((item) => item.id === id);
		return index === -1 ? Number.MAX_SAFE_INTEGER : index;
	};

	const workflow = defineWorkflow<PageState>({
		id: options.spec?.id ?? "page",
		title: options.spec?.title ?? "页面生成",
		init: initialPageState,
		steps: (
			[
				step(
					"classify",
					"识别任务",
					async ({ runtime, input, state, emit, signal }) => {
						const text = await consume(
							runtime,
							{
								role: "router",
								prompt: classifyPrompt(input, options.skills),
								skills: [],
							},
							emit,
							signal,
						);
						state.taskKind = parseTaskKind(text);
					},
				),

				// Clarify only when the answer would materially change the result.
				step("discover", "澄清需求", async (ctx) => {
					if (options.answerer === undefined) return;

					const text = await consume(
						ctx.runtime,
						{
							role: "router",
							cwd: ctx.workspace,
							prompt: [
								"判断这个需求还缺哪些关键信息，缺到会改变做法才提问。",
								"关键信息只有三类：目标动作、受众、必须包含的模块。",
								"如果都清楚了，只回两个字：SKIP。",
								"否则只回一个表单块，不要别的文字：",
								'<question-form id="discovery" title="快速对齐">',
								'{"questions":[{"id":"goal","label":"...","type":"text","required":true}]}',
								"</question-form>",
								"",
								`需求：${ctx.input}`,
							].join("\n"),
							skills: [],
							mcp: [],
						},
						ctx.emit,
						ctx.signal,
					);

					const form = parseQuestionForm(text);
					if (form === undefined) return;

					const answers = await options.answerer?.(form);
					if (answers === undefined) return;

					ctx.state.consultation = [
						...ctx.state.consultation,
						renderAnswers(form, answers),
					];
					await appendNote(
						ctx.workspace,
						"orchestrator",
						`澄清了 ${Object.keys(answers).length} 个问题`,
					);
				}),

				step("assemble", "装配规则", async ({ rules, state }) => {
					// An external design source wins over built-in theme entries with the same name.
					if (options.designSource !== undefined) {
						const imported = await importDesignTokens(options.designSource);
						const merged: Tokens = {
							...tokens,
							color: { ...tokens.color, ...imported.color },
							font: { ...tokens.font, ...imported.font },
							radius: { ...tokens.radius, ...imported.radius },
							space: { ...tokens.space, ...imported.space },
						};
						tokens = scaleFonts(merged, options.fontScale ?? "md");
					}

					state.experts.rules = `主题 ${stringRule(rules, "theme", "brand")} · 断点 ${stringRule(
						rules,
						"breakpoints",
						"1440, 768, 375",
					)}`;
				}),

				// Create the ledger: original request, plan, task table and collaboration record.
				step("plan", "建立协作账本", async (ctx) => {
					await openLedger(ctx.workspace, {
						task: ctx.input,
						plan: [
							`目标：${target.title}，${options.experts.length} 个角色协作。`,
							"顺序：设计源 → 实现 → 构建 → 校验 → 复核 → 返工（最多",
							`${options.maxRepairRounds ?? 2} 轮）→ 交付。`,
							"原则：产出写文件，结论写文件，不靠对话传话。",
						].join(" "),
						tasks: [
							...agents.advisors.map((role) => ({
								id: role,
								role,
								desc: agents.expert(role).brief,
							})),
							...(agents.enabled("implement")
								? [
										{
											id: designerRole,
											role: designerRole,
											desc: agents.expert(designerRole).brief,
										},
									]
								: []),
							...(agents.enabled("review")
								? [
										{
											id: reviewerRole,
											role: reviewerRole,
											desc: agents.expert(reviewerRole).brief,
										},
									]
								: []),
						],
					});
					await appendNote(
						ctx.workspace,
						"orchestrator",
						"计划已写入，等待各角色执行",
					);
				}),

				// Write down what to build so every later role reads the same file instead of relying on prompt chatter.
				step("brief", "写任务说明", async (ctx) => {
					const { state, workspace } = ctx;
					await writeBrief(workspace, {
						input: ctx.input,
						target: target.id,
						tokens: tokens.color,
						rules: [
							stringRule(ctx.rules, "theme", "brand"),
							stringRule(ctx.rules, "breakpoints", "1440, 768, 375"),
						],
						delivery: deliveryRules(target, tokens),
					});
					state.experts.brief = FILES.brief;
				}),

				// Design stage: adopt the external design source when present, otherwise three experts produce it.
				step("design", "设计：产出设计源", async (ctx) => {
					if (options.designProvider !== undefined) {
						const provider = resolveDesignProvider(options.designProvider.id);
						if (provider === undefined) {
							throw new Error(`未知的设计源：${options.designProvider.id}`);
						}

						const payload = await provider.fetch({
							ref: options.designProvider.ref,
							...(options.designProvider.baseUrl === undefined
								? {}
								: { baseUrl: options.designProvider.baseUrl }),
							...(options.designProvider.token === undefined
								? {}
								: { token: options.designProvider.token }),
						});

						ctx.state.design = {
							tokens: {
								...(emptyDesignSource(tokens).tokens ?? {}),
								...payload.colors,
							},
							layout: [],
							components: payload.components.map((name) => ({
								name,
								fields: [],
							})),
							copy: {},
							notes: [`设计源：${provider.title}`],
						};
						return;
					}

					const orchestrator = resolveOrchestrator(
						options.orchestrator ?? "parallel",
					);
					await mkdir(join(ctx.workspace, "design"), { recursive: true });
					await Promise.all(
						agents.advisors.map((role) =>
							rm(join(ctx.workspace, "design", `${role}.md`), { force: true }),
						),
					);

					const parts = await orchestrator.execute(
						agents.advisors.map((role) => ({
							role,
							title: agents.expert(role).title,
							run: (task: TaskContext) =>
								consume(
									ctx.runtime,
									{
										role,
										cwd: task.cwd,
										prompt: pointerPrompt({
											role: agents.expert(role).title,
											read: [join(ctx.workspace, FILES.brief)],
											write: [join(ctx.workspace, "design", `${role}.md`)],
											extra: [
												"结合你的职责给出可执行的设计建议，不要写页面代码或 JSON。",
											],
										}),
										tools: WRITE_TOOLS,
									},
									ctx.emit,
									ctx.signal,
									// One advisor may stay silent; three silent advisors indicate a gateway fault (see below).
									{ allowEmpty: true },
								),
						})),
						{
							workspace: ctx.workspace,
							emit: (text) =>
								ctx.emit({ type: "agent:delta", text: `\n${text}\n` }),
						},
					);

					// Design advisors give opinions, not a spec to execute line by line.
					// The structured design source stays optional: theme tokens stay authoritative, layout/components are reference.
					const design = emptyDesignSource(tokens);
					const missing: string[] = [];
					const notes: string[] = [];

					for (const role of agents.advisors) {
						const fromFile = await readIfExists(
							ctx.workspace,
							`design/${role}.md`,
						);
						const text = (fromFile ?? parts[role] ?? "").trim();
						if (text.length === 0) missing.push(role);

						ctx.state.experts[role] = text;
						if (text.length > 0)
							notes.push(`${agents.expert(role).title}：${text.slice(0, 400)}`);

						await updateTask(ctx.workspace, role, {
							passes: text.length > 0,
							status: text.length > 0 ? "done" : "failed",
							artifacts: [`design/${role}.md`],
							result: text.length > 0 ? "顾问意见已产出" : "没有产出",
						});
						await mkdir(join(ctx.workspace, "design"), { recursive: true });
						await writeFile(
							join(ctx.workspace, "design", `${role}.md`),
							`${text}\n`,
							"utf8",
						);
						await appendProgress(ctx.workspace, `${role} 给出意见`);
						await appendNote(
							ctx.workspace,
							role,
							text.slice(0, 120) || "无产出",
						);
					}

					// Append rather than overwrite so clarification answers survive.
					ctx.state.consultation = [...ctx.state.consultation, ...notes];
					// Three empty results mean the gateway or model is unreachable: fail hard. Partial results degrade and are recorded.
					if (missing.length === agents.advisors.length) {
						throw new ExternalServiceError("模型网关", "设计专家全部没有产出", {
							retryable: true,
						});
					}
					if (missing.length > 0) {
						await appendNote(
							ctx.workspace,
							"orchestrator",
							`设计源缺失：${missing.join("、")}`,
						);
					}

					ctx.state.design = { ...design, notes };
				}),

				// Persist the design source: it is a deliverable and the input for implementation.
				step("spec", "固化设计源", async ({ state, workspace }) => {
					const spec = state.design;
					if (spec === undefined) return;

					const path = join(workspace, "design", "spec.json");
					await mkdir(join(path, ".."), { recursive: true });
					await writeFile(path, `${JSON.stringify(spec, null, 2)}\n`, "utf8");
				}),

				// Implementation stage: code is written from the design source only.
				step("implement", "生成页面代码", async (ctx) => {
					const designSystem = await designSystemOf();
					const template = await templateOf(ctx.input);
					const examplePath =
						template === undefined
							? undefined
							: await materializeExample(template, ctx.workspace);
					const kit =
						options.uiKit === undefined
							? undefined
							: resolveUiKit(options.uiKit);

					// Prefix fingerprint: prompt caching needs a stable prefix; when it changes, name the section.
					const promptText = composeDesignerPrompt({
						designSystem,
						template,
						brief: ctx.input,
						notes: ctx.state.consultation,
					});
					const current = fingerprint(splitPrompt(promptText));
					ctx.publish({
						type: "prompt:cache",
						hash: current.hash,
						changed: drift(ctx.state.promptFingerprint, current),
					});
					ctx.state.promptFingerprint = current;

					const implementResult = await consume(
						ctx.runtime,
						{
							role: designerRole,
							cwd: ctx.workspace,
							// Three layers: designer persona + full design system + template workflow.
							prompt: composeDesignerPrompt({
								designSystem,
								template,
								brief: ctx.input,
								notes: ctx.state.consultation,
								extra: [
									...(kit === undefined
										? []
										: [`组件库：${kit.title}`, ...kit.guidance]),
									`交付位置：${entryOf(target) ?? target.artifacts[0] ?? "src/"}`,
									...(ctx.state.consultation.length === 0
										? []
										: ["设计顾问意见在下方，按你的判断采纳"]),
									...(examplePath === undefined
										? []
										: [
												`参考成品：${examplePath}（借它的风格与密度，不要照抄结构）`,
											]),
								].filter((line) => line.length > 0),
							}),
							tools: WRITE_TOOLS,
						},
						ctx.emit,
						ctx.signal,
						{ allowEmpty: true },
					);

					// Judge by artifacts: without a file the reply must carry the full document; neither means failure.
					const produced = entryOf(target) ?? target.artifacts[0];
					const wroteFile =
						produced !== undefined && existsSync(join(ctx.workspace, produced));

					// Only "nothing done" fails; a delivered fragment falls back to the minimal envelope and counts as warn.
					if (!wroteFile && implementResult.trim().length === 0) {
						throw new ExternalServiceError(
							"模型网关",
							"实现专家既没写文件，也没有任何回复",
							{
								retryable: true,
							},
						);
					}

					ctx.state.experts[designerRole] = implementResult;
					await updateTask(ctx.workspace, designerRole, {
						status: "done",
						// Static pages record artifact files; engineering targets record the artifact directory the build produced.
						artifacts: [entryOf(target) ?? target.artifacts[0] ?? "src/"],
						result: implementResult.slice(0, 160) || "已写文件",
					});
					await appendProgress(ctx.workspace, "页面代码已生成");
					await appendNote(
						ctx.workspace,
						designerRole,
						implementResult.slice(0, 120) || "已写文件",
					);
				}),

				step("scaffold", "准备工程", async ({ workspace }) => {
					const kit =
						options.uiKit === undefined
							? undefined
							: resolveUiKit(options.uiKit);
					await scaffold(target, workspace, kit);
				}),

				step("build", "构建", async ({ workspace, signal }) => {
					if (target.build === undefined) return;
					await run(target.build, {
						cwd: workspace,
						timeoutMs: 300_000,
						signal,
					});
				}),

				step("compose", "合成页面", async (ctx) => {
					await composePage(
						ctx.state,
						ctx.workspace,
						tokens,
						target,
						designerRole,
					);
				}),

				step("verify", "规范校验", async ({ state, workspace }) => {
					state.findings = [
						...(await runChecks(checks, state)),
						// Anchor check: later comments depend on locating regions, so verify the map.
						...anchorChecks(state.html),
					];
					state.report = buildReport(state.findings);

					await updateTask(workspace, designerRole, {
						passes: state.report.ok,
						status: state.report.ok ? "done" : "running",
						artifacts:
							state.experts.built === undefined ? [] : [state.experts.built],
						result: `通过 ${state.report.summary.pass} · 待确认 ${state.report.summary.warn} · 未通过 ${state.report.summary.fail}`,
					});
					await appendProgress(
						workspace,
						`校验：通过 ${state.report.summary.pass} · 未通过 ${state.report.summary.fail}`,
					);
				}),

				step("verify-browser", "浏览器校验", async ({ state, workspace }) => {
					if (!target.checks.includes("browser")) return;

					const entry = state.experts.built;
					if (entry === undefined) return;

					const findings = await runBrowserChecks({
						root: workspace,
						entry,
						primaryColor: tokens.color["brand-primary"] ?? "",
					});

					state.findings = [...state.findings, ...findings];
					state.report = buildReport(state.findings);
				}),

				// Human-perspective review runs only with a page artifact; its conclusions merge into the report.
				step("review", "专家复核", async (ctx) => {
					if (ctx.state.experts.built === undefined) return;

					const review = await consume(
						ctx.runtime,
						{
							role: reviewerRole,
							cwd: ctx.workspace,
							prompt: pointerPrompt({
								role: agents.expert(reviewerRole).title,
								read: [
									entryOf(target) ?? target.artifacts[0] ?? "",
									FILES.brief,
								],
								write: [FILES.review],
								extra: ["指出三个最该改的问题，每条一行：问题 → 建议。"],
							}),
							tools: WRITE_TOOLS,
						},
						ctx.emit,
						ctx.signal,
						{ allowEmpty: true },
					);
					ctx.state.experts[reviewerRole] = review;

					const fromFile = await readIfExists(ctx.workspace, FILES.review);
					if (fromFile !== undefined)
						ctx.state.experts[reviewerRole] = fromFile;

					await updateTask(ctx.workspace, reviewerRole, {
						passes: review.trim().length > 0,
						status: review.trim().length > 0 ? "done" : "failed",
						artifacts: [FILES.review],
						result: review.trim().split("\n")[0]?.slice(0, 120) ?? "",
					});
					await appendNote(
						ctx.workspace,
						reviewerRole,
						review.trim().slice(0, 80) || "无意见",
					);
				}),

				// Review panel: five perspectives score independently; convergence needs a pass with no must-fix items.
				step("critique", "评审团", async (ctx) => {
					if (ctx.state.html.trim().length === 0) return;

					const designSystem = await designSystemOf();
					const artifact = ctx.state.html.slice(0, 12_000);
					const verdicts = await Promise.all(
						PANEL_ROLES.map(async (role) => {
							const text = await consume(
								ctx.runtime,
								{
									role: agents.critic,
									cwd: ctx.workspace,
									prompt: panelPrompt({
										role,
										brief: ctx.input,
										artifact,
										...(designSystem === undefined
											? {}
											: { designSystemDoc: designSystem.doc }),
									}),
								},
								() => undefined,
								ctx.signal,
								// parseVerdict defaults reviewer output (empty = 0), so silence never counts as a gateway fault.
								{ allowEmpty: true },
							);

							return parseVerdict(role.id, text);
						}),
					);

					const result = converge(
						1,
						verdicts,
						options.critique ?? DEFAULT_CRITIQUE,
					);
					ctx.state.findings = [
						...ctx.state.findings,
						...critiqueFindings(result),
					];
					ctx.state.report = buildReport(ctx.state.findings);

					await appendNote(
						ctx.workspace,
						"orchestrator",
						`评审团 ${result.composite} 分${result.converged ? "，收敛" : "，需要返工"}`,
					);
				}),

				// Failed checks go back to the responsible expert until they pass or the round limit is reached.
				step("refine", "按检查返工", async (ctx) => {
					await refine(ctx, options, checks, tokens, target, agents);
				}),

				step("deliver", "交付", async ({ state }) => {
					state.artifacts = [
						...buildArtifacts(state, tokens),
						...(state.design === undefined
							? []
							: [
									{
										name: "design.json",
										kind: "json" as const,
										contents: `${JSON.stringify(state.design, null, 2)}\n`,
									},
								]),
						...(state.conflicts.length === 0
							? []
							: [
									{
										name: "conflicts.md",
										kind: "markdown" as const,
										contents: renderConflicts(state.conflicts),
									},
								]),
					];
				}),
			] as readonly Step<PageState>[]
		)
			// Steps disabled in the orchestration file do not run; order still follows code dependencies.
			.filter((item) => enabled(item.id))
			// Order comes from the orchestration file, not from how the code happens to be written.
			.sort((a, b) => orderOf(a.id) - orderOf(b.id))
			.map((item) => ({
				...item,
				run: (context) =>
					item.run({
						...context,
						runtime: agents.runtime(item.id, context.runtime, (name) =>
							context.publish({ type: "agent:tool", name }),
						),
					}),
			})),
	});
	if (options.spec !== undefined) {
		const implemented = new Set(workflow.steps.map((item) => item.id));
		for (const configured of options.spec.steps) {
			if (configured.enabled && !implemented.has(configured.id))
				throw new Error(
					`专家团「${options.spec.title}」的步骤「${configured.title}」尚未实现`,
				);
		}
	}
	return workflow;
}
