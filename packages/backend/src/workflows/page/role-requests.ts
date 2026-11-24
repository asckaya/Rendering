import { join } from "node:path";
import type {
	AgentRequest,
	AgentRuntime,
} from "../../core/agents/agent-runtime";
import type { ExpertConfig } from "../../core/config/expert-config";
import {
	type DesignSystem,
	designSystemContext,
} from "../../core/design/design-system";
import {
	describeTools,
	requireDesignTools,
} from "../../core/design/tools/design-tools";
import type { StepEvent } from "../../core/run/event-bus";
import type { PageWorkflowOptions } from "./options";
import type { Stage } from "./prompts";

/** Resolve each stage against the real expert library, once for the whole run. */
export class ExpertConfigurationError extends Error {}

/**
 * One expert per stage, resolved once. A missing expert or skill fails the run at start rather
 * than degrading silently.
 */
export function createRoleRequests(options: PageWorkflowOptions) {
	const experts = new Map<string, ExpertConfig>();
	for (const expert of options.experts) {
		if (experts.has(expert.id))
			throw new ExpertConfigurationError(`专家标识重复：${expert.id}`);
		experts.set(expert.id, expert);
	}
	const skills = new Map(
		options.skills.map((skill) => [skill.meta.name, skill]),
	);
	const step = (id: string) =>
		options.spec?.steps.find((item) => item.id === id);
	const enabled = (id: string) =>
		options.spec === undefined || step(id)?.enabled === true;
	const roleFor = (id: string, standardRole: string) =>
		step(id)?.role ?? standardRole;

	// Stage roles: the configuration may point a stage at another expert, by id.
	const ux = roleFor("ux", "ux");
	const ui = roleFor("ui", "ui");
	const designer = roleFor("implement", "page-designer");
	const reviewer = roleFor("review", "page-checker");
	const critic = roleFor("critique", reviewer);
	/**
	 * Design stages the team actually runs, in order, with the role each one uses: a stage left out
	 * of the spec has no role, and nothing downstream may invent a task for it.
	 */
	const design: { readonly stage: Stage; readonly role: string }[] = [];
	if (enabled("ux")) design.push({ stage: "ux", role: ux });
	if (enabled("ui")) design.push({ stage: "ui", role: ui });

	function expert(role: string) {
		const found = experts.get(role);
		if (!found)
			throw new ExpertConfigurationError(`专家团引用了未配置的专家：${role}`);
		return found;
	}
	function skillNames(names: readonly string[]) {
		const selected = [...new Set(names)];
		for (const name of selected)
			if (!skills.has(name))
				throw new ExpertConfigurationError(`专家团引用了不存在的技能：${name}`);
		return selected;
	}

	// Only stages this team actually runs need a usable expert behind them.
	const activeRoles = [
		...new Set(
			[
				["ux", ux],
				["ui", ui],
				["implement", designer],
				["review", reviewer],
				["critique", critic],
			]
				.filter(([stepId]) => enabled(stepId ?? ""))
				.map(([, role]) => role ?? ""),
		),
	].filter((role) => role.length > 0);
	for (const role of activeRoles) {
		const member = expert(role);
		skillNames(member.skills);
		requireDesignTools(member.designTools ?? []);
		for (const server of member.mcp)
			if (!/^[a-z0-9][a-z0-9_-]*$/u.test(server))
				throw new ExpertConfigurationError(
					`专家「${member.title}」的 MCP 服务器名不合法：${server}`,
				);
	}
	for (const configured of options.spec?.steps ?? []) {
		if (!configured.enabled) continue;
		if (configured.skills) skillNames(configured.skills);
		if (configured.role && configured.role !== "router")
			expert(configured.role);
	}

	/** Role contract, then skills, then tools, then the stage task. Stage config wins over expert defaults. */
	function prepare(
		stepId: string,
		request: AgentRequest,
		designSystem?: DesignSystem,
		requirements?: string,
	): AgentRequest {
		const configured = step(stepId);
		const role = configured?.role ?? request.role;
		// The router is a plain call: no expert, no skills, no persona.
		const member =
			role === "router" && !experts.has(role) ? undefined : expert(role);
		// Three sources, one list: expert defaults, stage overrides, then what the router matched.
		const names = skillNames([
			...(member?.skills ?? []),
			...(configured?.skills ?? []),
			...(options.matchedSkills?.(stepId) ?? []),
		]);
		const brandContext =
			member && designSystem ? designSystemContext(designSystem) : undefined;
		const sections = [
			...(member
				? [`# 专家：${member.title}`, member.instructions ?? member.brief]
				: []),
			...names.map((name) => {
				const skill = skills.get(name);
				if (!skill) throw new ExpertConfigurationError(`技能不存在：${name}`);
				return [
					`# 技能：${name}`,
					`技能目录：${skill.dir}`,
					`原始说明：${join(skill.dir, "SKILL.md")}`,
					"此技能引用的相对文件路径，以技能目录为基准。",
					skill.body,
				].join("\n\n");
			}),
			...(member?.designTools?.length
				? [describeTools(member.designTools)]
				: []),
			// Implementation prompts already contain this exact block; repair calls may not.
			...(brandContext && !request.prompt.includes(brandContext)
				? [brandContext]
				: []),
			...(requirements ? [requirements] : []),
			request.prompt,
			...(configured?.instructions?.length
				? ["# 本阶段补充要求", ...configured.instructions]
				: []),
		];
		const model = configured?.model ?? member?.model ?? request.model;
		const thinkingLevel = member?.thinkingLevel ?? request.thinkingLevel;
		const tools = configured?.tools ?? member?.tools ?? request.tools;
		const mcp = configured?.mcp ?? member?.mcp ?? request.mcp ?? [];
		return {
			...request,
			role,
			prompt: sections
				.filter((section) => section.length > 0)
				.join("\n\n---\n\n"),
			skills: names,
			designTools: member?.designTools ?? [],
			...(options.designProvider?.baseUrl
				? {
						designToolBaseUrls: {
							[options.designProvider.id]: options.designProvider.baseUrl,
						},
					}
				: {}),
			mcp,
			...(model === undefined ? {} : { model }),
			...(thinkingLevel === undefined ? {} : { thinkingLevel }),
			...(tools === undefined ? {} : { tools }),
		};
	}

	/**
	 * Findings whose owner is not an expert are structure or visual problems in the delivered page.
	 * They go to the expert that owns that dimension, and code problems to the implementer.
	 */
	function repairRole(owner: string | undefined): string {
		if (owner === undefined || owner === designer) return designer;
		if (owner === reviewer || owner === "review") return reviewer;
		// A one-expert team owns every dimension itself; only an active specialist gets its own findings.
		const visual =
			owner === ui ||
			owner === "ui" ||
			owner === "brand" ||
			owner === "components" ||
			owner === "tokens";
		if (visual) return activeRoles.includes(ui) ? ui : designer;
		const structure =
			owner === ux ||
			owner === "ux" ||
			owner === "layout" ||
			owner === "adaptation" ||
			owner === "structure";
		if (structure) return activeRoles.includes(ux) ? ux : designer;
		throw new ExpertConfigurationError(`校验结果引用了未配置的专家：${owner}`);
	}

	return {
		ux,
		ui,
		designer,
		reviewer,
		critic,
		design,
		enabled,
		expert,
		prepare,
		repairRole,
		runtime(
			stepId: string,
			runtime: AgentRuntime,
			publish: (event: StepEvent) => void,
			workspace: string,
			designSystemOf?: () => Promise<DesignSystem | undefined>,
			requirementsOf?: () => string,
		): AgentRuntime {
			return {
				id: runtime.id,
				async *run(request) {
					// The expert works in the run's workspace: relative paths in its prompt, its shell
					// and its writes must all land there, not in whatever directory started the app.
					const designSystem =
						request.role === "router" ? undefined : await designSystemOf?.();
					const prepared = {
						...prepare(
							stepId,
							request,
							designSystem,
							request.role === "router" ? undefined : requirementsOf?.(),
						),
						cwd: request.cwd ?? workspace,
					};
					for await (const event of runtime.run(prepared)) {
						if (event.type === "tool")
							publish({
								type: "agent:tool",
								name: event.name,
								...(event.target === undefined ? {} : { target: event.target }),
								...(event.ok === undefined ? {} : { ok: event.ok }),
							});
						else if (event.type === "turn")
							publish({
								type: "agent:turn",
								stopReason: event.stopReason,
								input: event.input,
								output: event.output,
								cacheRead: event.cacheRead,
							});
						yield event;
					}
				},
			};
		},
	};
}
export type RoleRequests = ReturnType<typeof createRoleRequests>;
