import { createPageSteps } from "./steps.ts";

export { isUsableDocument } from "./design-document.ts";

import { createHash } from "node:crypto";
import { PRODUCT_DIRS } from "../../core/config/product-dirs.ts";
import {
	type DesignSystem,
	loadDesignSystem,
} from "../../core/design/design-system.ts";
import { resolveTheme, type Tokens } from "../../core/design/design-tokens.ts";
import { DEFAULT_DEVICES } from "../../core/design/devices.ts";
import { resolveTarget } from "../../core/design/target.ts";
import {
	type DesignTemplate,
	loadTemplate,
	loadTemplates,
	pickTemplate,
} from "../../core/design/templates.ts";
import { DEFAULT_TIERS, scaleFonts } from "../../core/design/type-scale.ts";
import { stableJson } from "../../core/infra/stable-json.ts";
import { RunCancelled } from "../../core/run/errors.ts";
import { defineWorkflow, type Workflow } from "../../core/run/workflow.ts";
import type { StepContext } from "../../core/run/workflow-step.ts";
import { renderRequirements } from "../../core/run/workspace-files.ts";
import { buildArtifacts } from "./artifacts.ts";
import { pageChecks } from "./checks.ts";
import { PAGE_AMENDMENT_POLICY, PAGE_DEFAULT_SCOPE } from "./policy.ts";
/** Tools that read, write and execute: experts inspect the ground truth instead of trusting prompt prose. */
import type { Stage } from "./prompts.ts";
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
	// Skills the router picked per stage. The map is filled by `match-skills` and read by every
	// agent call, so what the prompt says and what the ledger records cannot diverge.
	const matchedSkills = new Map<string, readonly string[]>();

	const agents = createRoleRequests({
		...options,
		matchedSkills: (stepId) => matchedSkills.get(stepId) ?? [],
	});
	const designerRole = agents.designer;
	const reviewerRole = agents.reviewer;
	const theme = resolveTheme(options.theme ?? "brand-blue");
	const tokens: Tokens = scaleFonts(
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
		if (!options.designSystem) return undefined;
		designSystemPromise ??= loadDesignSystem(
			designSystemRoot,
			options.designSystem,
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
	const enabled = (id: string) =>
		options.spec === undefined ||
		options.spec.steps.some((item) => item.id === id && item.enabled);

	// A team without a structure or visual expert must not be judged on their output: solo has
	// one designer, so demanding ux/ui deliverables would warn on every single delivery.
	const checks = pageChecks(
		{
			designer: designerRole,
			...(enabled("ux") ? { ux: agents.ux } : {}),
			...(enabled("ui") ? { ui: agents.ui } : {}),
		},
		target.id !== "static-html",
	).filter((check) => target.checks.includes(check.id));
	const orderOf = (id: string) =>
		options.spec?.steps.findIndex((item) => item.id === id) ?? 0;
	const wants = (state: PageState, stage: Stage) =>
		state.route === undefined || state.route.stages.includes(stage);

	const execution = createPageSteps({
		options,
		agents,
		designerRole,
		reviewerRole,
		initialTokens: tokens,
		theme,
		target,
		devices,
		checks,
		matchedSkills,
		designSystemOf,
		templateOf,
	});
	const workflow = defineWorkflow<PageState>({
		id: options.spec?.id ?? "page",
		title: options.spec?.title ?? "页面生成",
		preview: (state) => ({
			artifacts: buildArtifacts(
				state,
				state.effectiveTokens ?? execution.getTokens(),
			),
			...(state.artifactDir ? { directory: state.artifactDir } : {}),
			...(state.previewEntry ? { entry: state.previewEntry } : {}),
		}),
		...(options.spec?.concurrency === undefined
			? {}
			: { concurrency: options.spec.concurrency }),
		revision: createHash("sha256")
			.update(
				stableJson({
					spec: options.spec,
					contracts: options.contracts,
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
													"请使用确认卡片下方的按钮继续、修改方案或停止任务。当前方案摘要：",
													`累计补充：${state.clarifications.join("；").slice(-1200)}`,
													...agents.design
														.map((member) =>
															state.experts[member.role]?.slice(0, 600),
														)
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
							await execution.syncBrief(ctx);
						},
					},
				}),
		async amend(ctx, answers) {
			if (
				answers.decision !== undefined &&
				PAGE_AMENDMENT_POLICY.repairActions.includes(answers.decision.trim())
			) {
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
				const selected = (answers.scope ?? PAGE_DEFAULT_SCOPE)
					.split("\n")
					.flatMap((name) => {
						const stage = PAGE_AMENDMENT_POLICY.scope[name];
						return stage ? [stage as Stage] : [];
					});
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
			await execution.syncBrief(ctx);
		},
		async restore(state) {
			execution.restore(state);
		},
		init: initialPageState,
		steps: execution.steps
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
					if (!GATE_FREE.has(item.id) && state.handoff !== undefined)
						return "需求已转人工处理";
					const own = item.when?.(state);
					if (own !== undefined) return own;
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
						!(item.id === "refine" && state.manualRepair) &&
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
							context.publish,
							context.workspace,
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
												"请使用下方按钮接受当前结果并交付、继续修复或停止任务。接受交付不会改变检查结果。",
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
