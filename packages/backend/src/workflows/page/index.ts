import { PRODUCT_DIRS } from "../../core/config/product-dirs";
import {
	type DesignSystem,
	loadDesignSystem,
} from "../../core/design/design-system";
import { resolveTheme, type Tokens } from "../../core/design/design-tokens";
import { DEFAULT_DEVICES } from "../../core/design/devices";
import { resolveTarget } from "../../core/design/target";
import {
	type DesignTemplate,
	loadTemplate,
	loadTemplates,
	pickTemplate,
} from "../../core/design/templates";
import { DEFAULT_TIERS, scaleFonts } from "../../core/design/type-scale";
import { defineWorkflow, type Workflow } from "../../core/run/workflow";
import type { StepContext } from "../../core/run/workflow-step";
import { renderRequirements } from "../../core/run/workspace-files";
import { pageChecks } from "./checks";
import { createRoleRequests } from "./role-requests";
import { initialPageState, type PageState } from "./state";
import { createPageSteps } from "./steps";

export type { PageWorkflowOptions } from "./options";
export type { PageState } from "./state";
export { isUsableDocument } from "./steps";

import type { PageWorkflowOptions } from "./options";

/** Steps that still make sense after a human takes over: they explain the decision and deliver it. */
const GATE_FREE = new Set([
	"classify",
	"match-skills",
	"route-demand",
	"deliver",
]);

/**
 * Page generation workflow: classify → assemble → experts in parallel → compose → checks → deliver.
 *
 * This file is the composition: resolve options into concrete dependencies, then let the step
 * module do the work. Depends only on the AgentRuntime port, not on a specific harness.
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
	const designSystemOf = async (): Promise<DesignSystem | undefined> => {
		designSystemPromise ??= loadDesignSystem(
			designSystemRoot,
			options.designSystem ?? "eastern",
		);
		return designSystemPromise;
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
		steps: createPageSteps({
			options,
			agents,
			designerRole,
			reviewerRole: agents.reviewer,
			initialTokens: tokens,
			theme,
			target,
			devices,
			checks,
			matchedSkills,
			designSystemOf,
			templateOf,
		})
			// Steps disabled in the orchestration file do not run; order still follows code dependencies.
			.filter((item) => enabled(item.id))
			// Order comes from the orchestration file, not from how the code happens to be written.
			.sort((a, b) => orderOf(a.id) - orderOf(b.id))
			// A routed request stops after the transfer note: every design step reports why it did not
			// run instead of completing with an empty result. A step that also has its own condition
			// keeps both gates — the handoff wins, because it is the stronger decision.
			.map((item) => {
				const own = item.when;
				const when = GATE_FREE.has(item.id)
					? own
					: (state: PageState) =>
							state.handoff === undefined ? own?.(state) : "需求已转人工处理";
				return {
					...item,
					...(when === undefined ? {} : { when }),
					run: (context: StepContext<PageState>) =>
						item.run({
							...context,
							runtime: agents.runtime(
								item.id,
								context.runtime,
								context.publish,
								context.workspace,
								designSystemOf,
								() =>
									renderRequirements(
										context.input,
										context.state.clarifications,
									),
							),
						}),
				};
			}),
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
