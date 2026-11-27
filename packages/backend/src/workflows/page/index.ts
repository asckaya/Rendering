import {
	bindSkillOntology,
	loadOntology,
	matchOntology,
	ontologyPrompt,
} from "../../core/skills/skill-ontology";
import { isUsableDocument } from "./design-document";
import { repairFingerprint } from "./repair-fingerprint";

export { isUsableDocument } from "./design-document";

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import {
	drift,
	fingerprint,
	splitPrompt,
} from "../../core/agents/prompt-cache";
import { composeDesignerPrompt } from "../../core/agents/prompts/designer";
import { PRODUCT_DIRS } from "../../core/config/product-dirs";
import { stringRule } from "../../core/config/rule-resolver";
import { importDesignTokens } from "../../core/design/design-source";
import {
	type DesignSystem,
	loadDesignSystem,
	mergeDesignTokens,
} from "../../core/design/design-system";
import { resolveTheme, type Tokens } from "../../core/design/design-tokens";
import { DEFAULT_DEVICES } from "../../core/design/devices";
import {
	resolveDesignProvider,
	resolveUiKit,
} from "../../core/design/integrations/index";
import { loadItSpec } from "../../core/design/it-spec";
import { scaffold } from "../../core/design/scaffold";
import { entryOf, resolveTarget } from "../../core/design/target";
import {
	type DesignTemplate,
	loadTemplate,
	loadTemplates,
	materializeExample,
	pickTemplate,
} from "../../core/design/templates";
import {
	DEFAULT_TIERS,
	loadTypeTiers,
	rampPixels,
	scaleFonts,
} from "../../core/design/type-scale";
import { anchorChecks } from "../../core/design/ui-map";
import { runBrowserChecks } from "../../core/infra/browser-checks";
import { run } from "../../core/infra/exec";
import { stableJson } from "../../core/infra/stable-json";
import {
	loadRoutingPolicy,
	routeDemand,
} from "../../core/routing/demand-routing";
import { deliverHandoff } from "../../core/routing/handoff";
import { type Finding, runChecks } from "../../core/run/checks";
import {
	converge,
	critiqueFindings,
	DEFAULT_CRITIQUE,
	PANEL_ROLES,
	panelPrompt,
	parseVerdict,
} from "../../core/run/critique";
import { ExternalServiceError, RunCancelled } from "../../core/run/errors";
import {
	appendNote,
	appendProgress,
	openLedger,
	updateTask,
} from "../../core/run/ledger";
import { renderAnswers } from "../../core/run/questions";
import { buildReport } from "../../core/run/report";
import { defineWorkflow, type Workflow } from "../../core/run/workflow";
import type { Step, StepContext } from "../../core/run/workflow-step";
import { step } from "../../core/run/workflow-step";
import {
	FILES,
	readIfExists,
	renderRequirements,
	writeBrief,
} from "../../core/run/workspace-files";
import {
	DEFAULT_MAX_PER_STAGE,
	loadMatchingPolicy,
} from "../../core/skills/matching-policy";
import {
	type AgentReply,
	type Ask,
	consult,
	consume,
	WRITE_TOOLS,
} from "./agent";
import { buildArtifacts, renderConflicts } from "./artifacts";
import { pageChecks } from "./checks";
import { composePage } from "./compose";
import {
	type DesignSource,
	deliveryRules,
	emptyDesignSource,
	pointerPrompt,
} from "./design-source";
import { isCompleteDocument } from "./html";
/** Tools that read, write and execute: experts inspect the ground truth instead of trusting prompt prose. */
import { parseRoute, planSkills, routePrompt, type Stage } from "./prompts";
import { refine } from "./refine";
import { reviewFindings } from "./review-findings";
import { createRoleRequests } from "./role-requests";
import { initialPageState, type PageState } from "./state";

export type { PageWorkflowOptions } from "./options";
export type { PageState } from "./state";

import type { PageWorkflowOptions } from "./options";

/**
 * Page generation workflow: classify → assemble → experts in parallel → compose → checks → deliver.
 *
 * Depends only on the AgentRuntime port, not on a specific harness.
 */
export function pageWorkflow(
	options: PageWorkflowOptions,
): Workflow<PageState> {
	// Skills the router picked per stage. The map is filled by `match-skills` and read by every
	// agent call, so what the prompt says and what the ledger records cannot diverge.
	const matchedSkills = new Map<string, readonly string[]>();
	let ontologyPromise: ReturnType<typeof loadOntology> | undefined;
	const getOntology = () =>
		(ontologyPromise ??= loadOntology(
			options.ontologyRoot ?? "config/ontology",
		).then((graph) => bindSkillOntology(graph, options.skills)));
	const agents = createRoleRequests({
		...options,
		matchedSkills: (stepId) => matchedSkills.get(stepId) ?? [],
	});
	const designerRole = agents.designer;
	const reviewerRole = agents.reviewer;
	const theme = resolveTheme(options.theme ?? "brand-blue");
	let tokens: Tokens = scaleFonts(
		theme.tokens,
		DEFAULT_TIERS[options.fontScale ?? "md"],
	);
	const target = resolveTarget(options.target ?? "static-html");
	const devices = options.devices ?? DEFAULT_DEVICES;

	// Design systems and templates come from directories, not from hard-coded brand language.
	const designSystemRoot =
		options.designSystemRoot ?? PRODUCT_DIRS.designSystems;
	const templateRoot = options.templateRoot ?? PRODUCT_DIRS.templates;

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
	const checks = pageChecks(
		{ designer: designerRole, ux: agents.ux, ui: agents.ui },
		target.id !== "static-html",
	).filter((check) => target.checks.includes(check.id));

	/** Whether this request asks for a stage at all; internal plumbing is not gated. */
	const wants = (state: PageState, stage: Stage): boolean =>
		state.route === undefined || state.route.stages.includes(stage);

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

	async function syncBrief(ctx: StepContext<PageState>): Promise<void> {
		const { state, workspace } = ctx;
		await writeBrief(workspace, {
			input: ctx.input,
			clarifications: state.clarifications,
			target: target.id,
			tokens: tokens.color,
			rules: [
				stringRule(ctx.rules, "theme", "brand"),
				`字号档位：${ctx.state.typeTier?.title ?? "标准"}（×${
					ctx.state.typeTier?.multiplier ?? 1
				}，比例 ${ctx.state.typeTier?.ratio ?? 1.25}）`,
				`字阶：${Object.entries(tokens.font)
					.filter(([key]) => key.endsWith("-size"))
					.map(([key, value]) => `${key.replace("-size", "")} ${value}`)
					.join(" / ")}`,
				...(ctx.state.typeSources.length === 0
					? ["字体档位来自内置默认值"]
					: [`字体档位来源：${ctx.state.typeSources.join("、")}`]),
				`设备档：${devices.map((profile) => profile.title).join(" / ")}`,
			],
			delivery: deliveryRules(target, tokens, devices),
		});
		state.experts.brief = FILES.brief;
	}

	function answererFor(ctx: StepContext<PageState>): Ask | undefined {
		const ask = options.answerer;
		if (ask === undefined) return undefined;
		return async (form) => {
			const answers = await (ctx.waitForHuman
				? ctx.waitForHuman(() => ask(form))
				: ask(form));
			if (answers === undefined) return undefined;
			ctx.state.clarifications = [
				...ctx.state.clarifications,
				renderAnswers(form, answers),
			];
			// Persist before the answering expert resumes, so its file reads see every round.
			await syncBrief(ctx);
			return answers;
		};
	}

	async function produceDesignDoc(
		ctx: StepContext<PageState>,
		stage: {
			readonly role: string;
			readonly file: string;
			readonly reads: readonly string[];
			readonly extra: readonly string[];
		},
	): Promise<void> {
		const member = agents.expert(stage.role);
		const target = join(ctx.workspace, stage.file);
		await mkdir(join(ctx.workspace, "design"), { recursive: true });
		await rm(target, { force: true });

		const reply = await consult(
			ctx.runtime,
			{
				role: stage.role,
				cwd: ctx.workspace,
				prompt: pointerPrompt({
					role: member.title,
					read: [
						join(ctx.workspace, FILES.brief),
						...stage.reads.map((file) => join(ctx.workspace, file)),
					],
					write: [target],
					extra: [
						...stage.extra,
						"缺关键信息就问：回复末尾附一个 <question-form>，不要靠猜。",
					],
				}),
				tools: WRITE_TOOLS,
			},
			ctx.emit,
			ctx.signal,
			answererFor(ctx),
		);

		// The file is the deliverable; a reply without one still counts if it carries the document.
		let text = (
			(await readIfExists(ctx.workspace, stage.file)) ?? reply.text
		).trim();
		if (text.length === 0)
			throw new ExternalServiceError("模型网关", `${member.title} 没有产出`, {
				retryable: true,
			});

		// A narration is not a document. One pointed retry, then an honest failure: marking a stage
		// done on "Let me read the design system" turns the next expert into a guesser.
		if (!isUsableDocument(text)) {
			const retry = await consult(
				ctx.runtime,
				{
					role: stage.role,
					cwd: ctx.workspace,
					prompt: [
						`上一条回复只有过程叙述，没有可用的文档：${stage.file} 仍然是空的。`,
						`现在把完整文档写进 ${stage.file}：以 Markdown 标题开头，按节写清结论，不要解释你在做什么。`,
					].join("\n"),
					tools: WRITE_TOOLS,
				},
				ctx.emit,
				ctx.signal,
				answererFor(ctx),
			);
			text = (
				(await readIfExists(ctx.workspace, stage.file)) ?? retry.text
			).trim();
			if (!isUsableDocument(text))
				throw new ExternalServiceError(
					"模型网关",
					`${member.title} 没有产出可用文档（只有叙述，没有分节内容）`,
					{ retryable: true },
				);
		}

		ctx.state.experts[stage.role] = text;
		await writeFile(target, `${text}\n`, "utf8");
		await updateTask(ctx.workspace, stage.role, {
			passes: true,
			status: "done",
			artifacts: [stage.file],
			result: text.slice(0, 160),
		});
		await appendProgress(ctx.workspace, `${member.title} 完成 ${stage.file}`);
		await appendNote(ctx.workspace, stage.role, text.slice(0, 120));
	}

	/**
	 * One browser pass, shared by verification and repair: repair must fail for the same reasons
	 * verification would, otherwise a round can settle on stale evidence.
	 */
	async function browserFindings(
		state: PageState,
		workspace: string,
	): Promise<readonly Finding[]> {
		if (!target.checks.includes("browser")) return [];
		const entry = state.experts.built;
		if (entry === undefined) return [];
		const itSpec =
			options.standardsRoot === undefined
				? undefined
				: await loadItSpec(options.standardsRoot);
		return runBrowserChecks({
			...(options.browserExecutable
				? { browserExecutable: options.browserExecutable }
				: {}),
			root: workspace,
			entry,
			primaryColor: tokens.color["brand-primary"] ?? "",
			devices,
			tokens,
			ramp: rampPixels(
				state.typeTier ?? DEFAULT_TIERS[options.fontScale ?? "md"],
			),
			itSpec,
		});
	}

	const workflow = defineWorkflow<PageState>({
		id: options.spec?.id ?? "page",
		title: options.spec?.title ?? "页面生成",
		preview: (state) => ({
			artifacts: buildArtifacts(state, state.effectiveTokens ?? tokens),
			...(state.artifactDir ? { directory: state.artifactDir } : {}),
		}),
		...(options.spec?.concurrency === undefined
			? {}
			: { concurrency: options.spec.concurrency }),
		revision: createHash("sha256")
			.update(
				stableJson({
					spec: options.spec,
					experts: options.experts,
					skills: options.skills.map((skill) => ({
						meta: skill.meta,
						body: skill.body,
					})),
					target: options.target,
					theme: options.theme,
					fontScale: options.fontScale,
					themeMode: options.themeMode,
					designSystem: options.designSystem,
					template: options.template,
					uiKit: options.uiKit,
					feedback: options.feedback,
					maxRepairRounds: options.maxRepairRounds,
				}),
			)
			.digest("hex"),
		...(options.spec?.engine === undefined
			? {}
			: { engine: options.spec.engine }),
		...(options.spec?.approvalBefore === undefined
			? {}
			: {
					approval: {
						before: options.spec.approvalBefore,
						form: (state: PageState) =>
							state.handoff !== undefined
								? undefined
								: {
										id: `design-approval-${state.clarifications.length}`,
										title: "设计方案已整理，请确认后开始生成页面",
										questions: [
											{
												id: "decision",
												label: [
													"输入“确认”继续；“修改方案”按下方影响范围重排；“停止”结束任务。当前方案摘要：",
													`累计补充：${state.clarifications.join("；").slice(-1200)}`,
													...agents.design
														.map((role) => state.experts[role]?.slice(0, 600))
														.filter((text) => text !== undefined),
												].join("\n\n"),
												type: "text" as const,
												options: [],
												required: true,
											},
											{
												id: "notes",
												label: "补充要求或方案修改意见（保留之前的需求）",
												type: "text" as const,
												options: [],
												required: false,
											},
										],
									},
						async accept(
							ctx: StepContext<PageState>,
							answers: Readonly<Record<string, string>>,
						) {
							if (answers.decision?.trim() !== "确认")
								throw new RunCancelled("design-approval");
							if (answers.notes?.trim())
								ctx.state.clarifications = [
									...ctx.state.clarifications,
									`人工确认时补充：${answers.notes.trim()}`,
								];
							await syncBrief(ctx);
						},
					},
				}),
		async amend(ctx, answers) {
			if (answers.decision?.trim() === "继续修复") {
				ctx.state.manualRepair = true;
				ctx.state.repairRevision = (ctx.state.repairRevision ?? 0) + 1;
				return;
			}
			if (answers.notes?.trim())
				ctx.state.clarifications = [
					...ctx.state.clarifications,
					`人工修改：${answers.notes.trim()}`,
				];
			if (ctx.state.route) {
				const stages: Record<string, Stage> = {
					业务: "business",
					品牌: "brand",
					结构: "ux",
					视觉: "ui",
					页面代码: "implement",
				};
				const selected = (answers.scope ?? "结构")
					.split("\n")
					.flatMap((name) => (stages[name] ? [stages[name]] : []));
				ctx.state.route = {
					...ctx.state.route,
					mode: "modify",
					stages: [
						...new Set<Stage>([
							...ctx.state.route.stages,
							...selected,
							"implement",
							"review",
							"refine",
						]),
					],
				};
			}
			await syncBrief(ctx);
		},
		async restore(state) {
			if (state.effectiveTokens !== undefined) tokens = state.effectiveTokens;
			matchedSkills.clear();
			for (const [stage, names] of Object.entries(
				state.skillPlan?.byStage ?? {},
			))
				matchedSkills.set(stage, names);
		},
		init: initialPageState,
		steps: (
			[
				step(
					"classify",
					"识别任务",
					async ({ runtime, input, state, emit, signal }) => {
						const ontology = await getOntology();
						const match = matchOntology(
							ontology,
							input,
							options.designSystem === "eastern",
						);
						const catalog = options.skills.filter(
							(skill) =>
								!ontology?.bindings.some((b) => b.skill === skill.meta.name),
						);
						const plan = parseRoute(
							await consume(
								runtime,
								{
									role: "router",
									prompt:
										routePrompt(input, catalog) +
										"\n本体候选（仅选本轮需要的阶段）：" +
										JSON.stringify(match) +
										"\n" +
										ontologyPrompt(ontology),
									skills: [],
								},
								emit,
								signal,
							),
						);
						state.route = plan;
						state.taskKind = plan.kind;
					},
				),

				// Skill selection: the router names skills from the real catalog, this step proves they exist.
				step(
					"match-skills",
					"智能匹配技能",
					async ({ state, workspace, input }) => {
						const plan = state.route;
						if (plan === undefined) return;
						const policy =
							options.policiesRoot === undefined
								? undefined
								: await loadMatchingPolicy(options.policiesRoot);
						const ontology = await getOntology();
						const match = matchOntology(
							ontology,
							input,
							options.designSystem === "eastern",
							plan.concepts,
						);
						const requested = Object.fromEntries(
							plan.stages.map((stage) => [
								stage,
								[
									...(match.byStage[stage] ?? []),
									...(plan.skills[stage] ?? []).filter(
										(name) =>
											!ontology?.bindings.some((b) => b.skill === name) ||
											match.byStage[stage]?.includes(name),
									),
								],
							]),
						);
						const resolved = planSkills(
							requested,
							options.skills,
							`${plan.reason}；本体 ${match.version}：${match.concepts.join("、")}；语义识别：${match.semanticConcepts.join("、") || "无"}${match.unknownConcepts.length ? `；未知概念已忽略：${match.unknownConcepts.join("、")}` : ""}`,
							policy?.maxPerStage ?? DEFAULT_MAX_PER_STAGE,
						);
						state.skillPlan = resolved;
						matchedSkills.clear();
						for (const [stage, names] of Object.entries(resolved.byStage))
							matchedSkills.set(stage, names);
						if (
							Object.keys(resolved.byStage).length === 0 &&
							resolved.dropped.length === 0
						)
							return;
						await appendNote(
							workspace,
							"orchestrator",
							`技能匹配：${
								Object.entries(resolved.byStage)
									.map(([stage, names]) => `${stage}←${names.join("/")}`)
									.join("；") || "无"
							}${
								resolved.dropped.length === 0
									? ""
									: `；忽略 ${resolved.dropped.join("、")}`
							}`,
						);
					},
				),

				// Demand routing: a policy decision made before any design work is spent.
				step("route-demand", "需求分流", async (ctx) => {
					const policy =
						options.policiesRoot === undefined
							? undefined
							: await loadRoutingPolicy(options.policiesRoot);
					const route = routeDemand(
						{
							input: ctx.input,
							kind: ctx.state.route?.kind ?? ctx.state.taskKind,
							project: basename(ctx.workspace),
							target: target.id,
						},
						policy,
					);
					ctx.state.demand = route;
					await appendNote(
						ctx.workspace,
						"orchestrator",
						`需求分流：${route.route === "auto" ? "自动执行" : "转人工"} —— ${route.reason}`,
					);
					if (route.route !== "manual") return;

					const handoff = await deliverHandoff({
						project: basename(ctx.workspace),
						facts: {
							input: ctx.input,
							kind: ctx.state.route?.kind ?? ctx.state.taskKind,
							project: basename(ctx.workspace),
							target: target.id,
						},
						route,
						integrations: route.integrations,
					});
					ctx.state.handoff = handoff.record;
					ctx.state.handoffArtifacts = handoff.artifacts;
				}),

				// Clarify only when the answer would materially change the result.
				// A form comes back only when an answer would change what gets built.
				step("discover", "澄清需求", async (ctx) => {
					if (options.answerer === undefined || !wants(ctx.state, "discover"))
						return;

					const reply = await consult(
						ctx.runtime,
						{
							role: "router",
							cwd: ctx.workspace,
							prompt: [
								"判断这个需求还缺哪些关键信息，缺到会改变做法才提问。",
								"关键信息只有三类：目标动作、受众、必须包含的模块。",
								"都清楚了就只回两个字：SKIP。",
								"缺信息时只回一个表单块，不要别的文字：",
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
						answererFor(ctx),
					);
					if (reply.answers === undefined) return;

					await appendNote(ctx.workspace, "orchestrator", "已向用户澄清需求");
				}),

				step("assemble", "装配规则", async ({ rules, state, workspace }) => {
					// Brand values from the design-system package are defaults; an explicit theme or
					// imported design source still wins. Without this the delivery tokens disagree with
					// the DESIGN.md the experts were told to follow (a real e2e run flagged 12px cards
					// as off-token while the brand doc asks for 12–16px).
					const designSystem = await designSystemOf();
					if (designSystem !== undefined)
						tokens = mergeDesignTokens(tokens, designSystem);
					// Font tiers resolve per project: the design system sets the ramp, the project's
					// `font-tiers.json` may override any of the three multipliers.
					const tiers = await loadTypeTiers({
						designSystemRoot: options.designSystemRoot,
						designSystem: options.designSystem,
						workspace,
					});
					const tier = tiers.tiers[options.fontScale ?? "md"];
					tokens = scaleFonts(tokens, tier);
					state.typeTier = tier;
					state.typeSources = tiers.sources;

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
						tokens = scaleFonts(merged, tier);
					}

					state.effectiveTokens = tokens;
					state.experts.rules = `主题 ${stringRule(rules, "theme", "brand")} · 断点 ${stringRule(
						rules,
						"breakpoints",
						"1440, 768, 375",
					)}`;
				}),

				...(options.spec?.steps.some((item) => item.id === "baseline")
					? [
							step<PageState>("baseline", "恢复已确认的上一版", async (ctx) => {
								if (
									!options.continuationSource ||
									!options.continuationReference
								)
									return;
								const reference = options.continuationReference;
								const html = await readIfExists(reference, "page.html");
								if (html !== undefined) {
									ctx.state.html = html;
									const output = entryOf(target);
									if (output !== undefined) {
										await mkdir(join(ctx.workspace, output, ".."), {
											recursive: true,
										});
										await writeFile(join(ctx.workspace, output), html);
										if (existsSync(join(reference, "assets")))
											await cp(
												join(reference, "assets"),
												join(ctx.workspace, output, "../assets"),
												{ recursive: true },
											);
										ctx.state.experts.built = output;
									}
								}
								for (const [role, file] of [
									[agents.ux, "ux.md"],
									[agents.ui, "ui.md"],
								]) {
									if (!role || !file) continue;
									const document = await readIfExists(reference, file);
									if (document !== undefined) {
										ctx.state.experts[role] = document;
										await mkdir(join(ctx.workspace, "design"), {
											recursive: true,
										});
										await writeFile(
											join(ctx.workspace, "design", file),
											document,
										);
									}
								}
								if (existsSync(join(reference, "app")))
									await cp(
										join(reference, "app"),
										join(ctx.workspace, "dist"),
										{ recursive: true },
									);
							}),
						]
					: []),

				// Create the ledger: original request, plan, task table and collaboration record.
				step("plan", "建立协作账本", async (ctx) => {
					await openLedger(ctx.workspace, {
						task: ctx.input,
						plan: [
							`目标：${target.title}，${options.experts.length} 个角色协作。`,
							`路由：${ctx.state.route?.kind ?? "page"} · ${ctx.state.route?.stages.join(" → ") ?? "全部阶段"}（${ctx.state.route?.reason ?? "未路由"}）。`,
							"顺序：结构 → 视觉 → 实现 → 构建 → 校验 → 复核 → 返工（最多",
							`${options.maxRepairRounds ?? 2} 轮）→ 交付。`,
							"原则：产出写文件，结论写文件，不靠对话传话。",
						].join(" "),
						tasks: [
							...agents.design.map((role) => ({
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
					await syncBrief(ctx);
				}),

				...(options.spec?.steps.some((item) => item.id === "business")
					? [
							step<PageState>("business", "业务准备", async (ctx) => {
								const text = await consume(
									ctx.runtime,
									{
										role: agents.ux,
										cwd: ctx.workspace,
										tools: ["read"],
										readOnly: true,
										prompt: `读取 brief.md，整理本轮的模块、字段、计算口径、模拟数据与待确认项。不得编写页面、不得发起工具写入；输出简洁业务交接，不能把假设写成东航正式规则。累计需求：\n${renderRequirements(ctx.input, ctx.state.clarifications)}`,
									},
									ctx.emit,
									ctx.signal,
								);
								ctx.state.preparation.business = text;
								await mkdir(join(ctx.workspace, "design"), { recursive: true });
								await writeFile(
									join(ctx.workspace, "design/business.md"),
									text,
								);
							}),
						]
					: []),
				...(options.spec?.steps.some((item) => item.id === "brand")
					? [
							step<PageState>("brand", "品牌准备", async (ctx) => {
								const system = await designSystemOf();
								const text = await consume(
									ctx.runtime,
									{
										role: agents.ui,
										cwd: ctx.workspace,
										tools: ["read"],
										readOnly: true,
										prompt: `核对本轮品牌规范、Logo 与素材路径、颜色字体和使用禁忌。只引用提供的资料，区分正式规范与建议；不设计布局，不改文件，不提出交互问题。输出简洁交接。资料：\n${system?.doc ?? "本轮没有提供正式 VIS，不能宣称满足官方标准"}`,
									},
									ctx.emit,
									ctx.signal,
								);
								ctx.state.preparation.brand = text;
								await mkdir(join(ctx.workspace, "design"), { recursive: true });
								await writeFile(join(ctx.workspace, "design/brand.md"), text);
							}),
						]
					: []),

				// Structure first: the implementation stage must not invent the information architecture.
				step("ux", "结构：信息架构与流程", async (ctx) => {
					if (!wants(ctx.state, "ux")) return;
					await produceDesignDoc(ctx, {
						role: agents.ux,
						file: "design/ux.md",
						reads: ["design/business.md", "design/brand.md"].filter((file) =>
							existsSync(join(ctx.workspace, file)),
						),
						extra: [
							"只决定结构：用户与主任务、信息架构、关键流程、区块顺序、状态、375 下的取舍。",
							"不写代码、不定颜色字号；甲方没给的设计要求不要自己发明，缺口写进「需要决策」。",
						],
					});
				}),

				// Then the visual stage, which refines the agreed structure into implementable specs.
				step("ui", "视觉：细化到规格", async (ctx) => {
					if (!wants(ctx.state, "ui")) return;
					await produceDesignDoc(ctx, {
						role: agents.ui,
						file: "design/ui.md",
						reads: ["design/ux.md"],
						extra: [
							"结构以 design/ux.md 为准，不改区块顺序；冲突写进「需要决策」。",
							"只细化到实现所需的程度；甲方与设计系统没给依据的风格不要自己发明。",
						],
					});
				}),

				// Persist the design source: it is a deliverable and the input for implementation.
				step("spec", "固化设计源", async ({ state, workspace }) => {
					if (options.designProvider !== undefined) {
						state.design = await providerDesign(options.designProvider, tokens);
					} else if (
						state.route?.stages.some(
							(stage) => stage === "ux" || stage === "ui",
						) === true &&
						state.design === undefined
					) {
						// The documents stay the deliverables; spec.json carries the shared tokens and a
						// short trace of who decided what, not a parsed copy of prose.
						state.design = {
							...emptyDesignSource(tokens),
							notes: agents.design
								.map((role) => state.experts[role]?.slice(0, 400) ?? "")
								.filter((text) => text.length > 0),
						};
					}

					const spec = state.design;
					if (spec === undefined) return;

					const path = join(workspace, "design", "spec.json");
					await mkdir(join(path, ".."), { recursive: true });
					await writeFile(path, `${JSON.stringify(spec, null, 2)}\n`, "utf8");
				}),

				// Implementation stage: code is written from the design source only.
				step("implement", "生成页面代码", async (ctx) => {
					if (!wants(ctx.state, "implement")) return;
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

					// Design documents stay in files: the implementer reads them with its own tools.
					const structure = existsSync(join(ctx.workspace, "design/ux.md"));
					const visual = existsSync(join(ctx.workspace, "design/ui.md"));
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

					const expectedOutput = entryOf(target) ?? target.artifacts[0];
					const previousContents = expectedOutput?.endsWith(".html")
						? await readIfExists(ctx.workspace, expectedOutput)
						: undefined;
					const implementReply: AgentReply = await consult(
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
									...(structure
										? [
												"结构设计：design/ux.md（先读，照此实现，不要改区块顺序）",
											]
										: []),
									...(visual
										? ["视觉规格：design/ui.md（先读，照此实现）"]
										: []),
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
						answererFor(ctx),
					);
					const implementResult = implementReply.text;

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

					if (
						options.spec?.engine === "langgraph" &&
						expectedOutput?.endsWith(".html")
					) {
						const after = await readIfExists(ctx.workspace, expectedOutput);
						if (
							after === previousContents &&
							isCompleteDocument(implementResult)
						) {
							await mkdir(join(ctx.workspace, expectedOutput, ".."), {
								recursive: true,
							});
							await writeFile(
								join(ctx.workspace, expectedOutput),
								implementResult,
							);
						} else if (
							after === previousContents &&
							previousContents !== undefined
						) {
							throw new ExternalServiceError(
								"实现专家",
								"本轮没有更新已有页面。需要在原页面上完成修改并写入完整结果，不能只返回说明或局部片段。",
								{ retryable: true },
							);
						} else if (
							after === undefined &&
							!/<[a-z][^>]*>/iu.test(implementResult)
						) {
							throw new ExternalServiceError(
								"实现专家",
								"没有可运行的页面代码，不能将说明文字当成交付。",
								{ retryable: false },
							);
						}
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

				// Comment-driven rework: one block at a time, everything else left alone.
				step("rework", "按意见返工局部", async (ctx) => {
					if (options.feedback === undefined || options.feedback.length === 0)
						return;
					const produced = entryOf(target) ?? target.artifacts[0];
					if (produced === undefined) return;

					for (const item of options.feedback) {
						await consult(
							ctx.runtime,
							{
								role: designerRole,
								cwd: ctx.workspace,
								prompt: [
									`只改一个区块：data-ui-id="${item.uiId}"（文件 ${item.file}）。`,
									`修改意见：${item.comment}`,
									"保留其余内容、布局、交互与所有 data-ui-id；不要把整页重做。",
									`完整的新交付写到 ${produced}，不要只回说明。`,
								].join("\n"),
								tools: WRITE_TOOLS,
							},
							ctx.emit,
							ctx.signal,
							answererFor(ctx),
						);
						await appendNote(
							ctx.workspace,
							designerRole,
							`局部返工 ${item.uiId}：${item.comment.slice(0, 60)}`,
						);
					}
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
					state.checkedSourceFingerprint = await repairFingerprint(
						workspace,
						!!target.build,
					);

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

					const findings = await browserFindings(state, workspace);

					state.findings = [...state.findings, ...findings];
					state.report = buildReport(state.findings);
				}),

				// Human-perspective review runs only with a page artifact; its conclusions merge into the report.
				step("review", "专家复核", async (ctx) => {
					if (
						!wants(ctx.state, "review") &&
						!["inspect", "research"].includes(ctxMode(ctx.state))
					)
						return;
					if (ctx.state.experts.built === undefined) {
						if (!["inspect", "research"].includes(ctxMode(ctx.state))) return;
						const text = await consume(
							ctx.runtime,
							{
								role: reviewerRole,
								cwd: ctx.workspace,
								readOnly: true,
								prompt: `这是只读检查/调研任务。只分析用户资料并给出带证据与待确认事项的结论，不能生成或修改页面，不把假设写成官方规则。\n${renderRequirements(ctx.input, ctx.state.clarifications)}`,
							},
							ctx.emit,
							ctx.signal,
						);
						ctx.state.experts[reviewerRole] = text;
						return;
					}

					const reviewReply = await consult(
						ctx.runtime,
						{
							role: reviewerRole,
							cwd: ctx.workspace,
							prompt: pointerPrompt({
								role: agents.expert(reviewerRole).title,
								read: [
									entryOf(target) ?? target.artifacts[0] ?? "",
									FILES.brief,
									...["design/ux.md", "design/ui.md"].filter((file) =>
										existsSync(join(ctx.workspace, file)),
									),
								],
								write: [FILES.review],
								extra:
									options.spec?.engine === "langgraph"
										? [
												`对照需求、设计和自动检查，最多给出 5 个关键问题。只输出 JSON：{"findings":[{"level":"warn|fail","message":"问题及验收方式","evidence":"页面具体证据","owner":"负责人"}]}。无问题时 findings: []。负责人只能选择 ${[agents.ux, agents.ui, designerRole].join("、")}。不修改页面或报告文件。`,
											]
										: ["指出三个最该改的问题，每条一行：问题 → 建议。"],
							}),
							tools: WRITE_TOOLS,
							...(options.spec?.engine === "langgraph"
								? { readOnly: true }
								: {}),
						},
						ctx.emit,
						ctx.signal,
						answererFor(ctx),
					);
					const review = reviewReply.text;
					if (options.spec?.engine === "langgraph") {
						ctx.state.findings = [
							...ctx.state.findings.filter(
								(finding) => !finding.check.startsWith("专家复核"),
							),
							...reviewFindings(review, [agents.ux, agents.ui, designerRole]),
						];
						ctx.state.report = buildReport(ctx.state.findings);
						await mkdir(join(ctx.workspace, "review"), { recursive: true });
						await writeFile(join(ctx.workspace, FILES.review), review);
					}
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
					if (!wants(ctx.state, "critique")) return;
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
					if (!wants(ctx.state, "refine")) return;
					await refine(
						ctx,
						ctx.state.manualRepair
							? { ...options, maxRepairRounds: 1 }
							: options,
						checks,
						tokens,
						target,
						agents,
						browserFindings,
						options.spec?.engine === "langgraph"
							? async (targets) => {
									const text = await consume(
										ctx.runtime,
										{
											role: reviewerRole,
											cwd: ctx.workspace,
											readOnly: true,
											prompt: `重新读取 ${entryOf(target) ?? "dist/index.html"} 和 brief.md，仅复核以下问题及相邻区域的回归，不重做整页设计评审：${JSON.stringify(targets.map(({ check, message, evidence }) => ({ check, message, evidence })))}。未修改的内容沿用已确认结论。只输出 JSON {"findings":[{"level":"warn|fail","message":"问题及验收方式","evidence":"具体证据","owner":"${designerRole}"}]}，无问题时 findings: []。不得凭上轮意见直接宣布已修好。`,
										},
										ctx.emit,
										ctx.signal,
										{ allowEmpty: true },
									);
									return reviewFindings(text, [
										agents.ux,
										agents.ui,
										designerRole,
									]);
								}
							: undefined,
					);
					ctx.state.manualRepair = false;
				}),

				step("deliver", "交付", async ({ state }) => {
					if (["inspect", "research"].includes(ctxMode(state)) && !state.html) {
						state.artifacts = [
							{
								name: "requirements.md",
								kind: "markdown",
								contents: renderRequirements(state.input, state.clarifications),
							},
							{
								name: "analysis.md",
								kind: "markdown",
								contents: state.experts[reviewerRole] ?? "",
							},
						];
						return;
					}
					if (state.handoff !== undefined) {
						state.artifacts = state.handoffArtifacts;
						return;
					}
					const matching =
						state.skillPlan === undefined ||
						(Object.keys(state.skillPlan.byStage).length === 0 &&
							state.skillPlan.dropped.length === 0)
							? []
							: [
									{
										name: "matching.md",
										kind: "markdown" as const,
										contents: renderMatching(state),
									},
								];
					state.artifacts = [
						...buildArtifacts(state, tokens),
						...[
							[agents.ux, "ux.md"],
							[agents.ui, "ui.md"],
						].flatMap(([role, name]) =>
							role && name && state.experts[role]
								? [
										{
											name,
											kind: "markdown" as const,
											contents: state.experts[role] ?? "",
										},
									]
								: [],
						),
						...Object.entries(state.preparation).map(([name, contents]) => ({
							name: `${name}.md`,
							kind: "markdown" as const,
							contents,
						})),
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
						...matching,
					];
				}),
			] as readonly Step<PageState>[]
		)
			// Steps disabled in the orchestration file do not run; order still follows code dependencies.
			.filter((item) => enabled(item.id))
			// Order comes from the orchestration file, not from how the code happens to be written.
			.sort((a, b) => orderOf(a.id) - orderOf(b.id))
			// A routed request stops after the transfer note: every design step reports why it did not
			// run instead of completing with an empty result.
			.map((item) => ({
				...item,
				...(options.spec?.steps.find((configured) => configured.id === item.id)
					?.dependsOn === undefined
					? {}
					: {
							dependsOn:
								options.spec.steps.find(
									(configured) => configured.id === item.id,
								)?.dependsOn ?? [],
						}),
				...(options.spec?.steps.find((configured) => configured.id === item.id)
					?.budget === undefined
					? {}
					: {
							budget:
								options.spec.steps.find(
									(configured) => configured.id === item.id,
								)?.budget ?? {},
						}),
				inputs:
					options.spec?.steps.find((configured) => configured.id === item.id)
						?.read ?? [],
				retrySafe:
					options.spec?.steps.find((configured) => configured.id === item.id)
						?.retrySafe ?? false,
				resources:
					options.spec?.steps.find((configured) => configured.id === item.id)
						?.write ?? [],
				when: (state: PageState) => {
					const own = item.when?.(state);
					if (own !== undefined) return own;
					if (!GATE_FREE.has(item.id) && state.handoff !== undefined)
						return "需求已转人工处理";
					if (
						options.spec?.engine === "langgraph" &&
						options.feedback?.length &&
						[
							"discover",
							"business",
							"brand",
							"ux",
							"ui",
							"implement",
							"critique",
						].includes(item.id)
					)
						return "局部批注修改：复用已有设计，直接返工受影响区块";

					if (
						["implement", "rework", "refine", "scaffold", "build"].includes(
							item.id,
						) &&
						["inspect", "research"].includes(ctxMode(state))
					)
						return "本轮是只读任务，不修改页面";
					if (
						[
							"business",
							"brand",
							"ux",
							"ui",
							"spec",
							"compose",
							"critique",
						].includes(item.id) &&
						["inspect", "research"].includes(ctxMode(state))
					)
						return "只读任务复用现有交付，不生成设计或页面";
					if (
						["verify", "verify-browser"].includes(item.id) &&
						["inspect", "research"].includes(ctxMode(state)) &&
						!state.html
					)
						return "本轮没有待测网页，只交付分析结果";
					if (item.id === "baseline" && !options.continuationSource)
						return "新会话没有上一版交付";
					if (item.id === "rework" && !options.feedback?.length)
						return "没有局部批注";
					if (
						ROUTED_STAGES.has(item.id) &&
						!(
							item.id === "review" &&
							["inspect", "research"].includes(ctxMode(state))
						) &&
						!wants(state, item.id as Stage)
					)
						return "任务计划未选择此专家阶段";
					return undefined;
				},
				run: (context) =>
					item.run({
						...context,
						runtime: agents.runtime(
							item.id,
							context.runtime,
							(name) => context.publish({ type: "agent:tool", name }),
							designSystemOf,
							() =>
								renderRequirements(context.input, context.state.clarifications),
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
	if (options.spec?.approveDelivery)
		return {
			...workflow,
			approvals: [
				...(workflow.approval ? [workflow.approval] : []),
				{
					before: "deliver",
					form: (state) =>
						state.handoff
							? undefined
							: {
									id: `delivery-approval-${state.repairRevision ?? 0}`,
									title: `交付前确认：${state.report?.summary.fail ?? 0} 项未通过，${state.report?.summary.warn ?? 0} 项待确认`,
									questions: [
										{
											id: "decision",
											label:
												"输入“确认交付”接受当前检查结果；“继续修复”授权再执行一轮定向修复；“停止”取消。通过情况不会因确认而变绿。",
											type: "text",
											options: [],
											required: true,
										},
									],
								},
					async accept(_ctx, answers) {
						if (answers.decision?.trim() !== "确认交付")
							throw new RunCancelled("delivery-approval");
					},
				},
			],
		};
	return workflow;
}

/**
 * Whether a reply is a document rather than a running commentary.
 *
 * Deliberately structural, not stylistic: a Markdown heading plus at least one more line. What the
 * document says is the expert's business; that it exists as a document is the pipeline's.
 */

/** Steps that still make sense after a human takes over: they explain the decision and deliver it. */
const ROUTED_STAGES = new Set([
	"business",
	"brand",
	"discover",
	"ux",
	"ui",
	"implement",
	"review",
	"critique",
	"refine",
]);

const GATE_FREE = new Set([
	"classify",
	"match-skills",
	"route-demand",
	"deliver",
]);

function ctxMode(state: PageState): string {
	return state.route?.mode ?? "create";
}

function renderMatching(state: PageState): string {
	const plan = state.skillPlan;
	if (plan === undefined) return "";
	const lines = [
		"# 技能匹配",
		"",
		`- 任务类型：${state.taskKind}`,
		`- 判断依据：${plan.reason}`,
		`- 技能库规模：${plan.catalogSize}`,
		"",
		"| 阶段 | 启用的技能 |",
		"| --- | --- |",
		...Object.entries(plan.byStage).map(
			([stage, names]) => `| ${stage} | ${names.join("、")} |`,
		),
	];
	if (plan.dropped.length > 0) {
		lines.push(
			"",
			"## 未采用的技能",
			"",
			...plan.dropped.map((item) => `- ${item}`),
		);
	}
	return `${lines.join("\n")}\n`;
}

async function providerDesign(
	input: NonNullable<PageWorkflowOptions["designProvider"]>,
	tokens: Tokens,
): Promise<DesignSource> {
	const provider = resolveDesignProvider(input.id);
	if (provider === undefined) throw new Error(`未知的设计源：${input.id}`);
	const payload = await provider.fetch({
		ref: input.ref,
		...(input.baseUrl === undefined ? {} : { baseUrl: input.baseUrl }),
		...(input.token === undefined ? {} : { token: input.token }),
	});
	return {
		...emptyDesignSource(tokens),
		tokens: { ...emptyDesignSource(tokens).tokens, ...payload.colors },
		components: payload.components.map((name) => ({ name, fields: [] })),
		notes: [`设计源：${provider.title}`],
	};
}
