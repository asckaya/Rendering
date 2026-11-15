import { join } from "node:path";
import type { AgentRequest, AgentRuntime } from "../../core/agent-runtime.ts";
import type { ExpertConfig } from "../../core/expert-config.ts";
import {
	describeTools,
	requireDesignTools,
} from "../../core/tools/design-tools.ts";
import type { PageWorkflowOptions } from "./options.ts";

/** Resolve each stage against the real expert library, once for the whole run. */
export class ExpertConfigurationError extends Error {}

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
	const designer = roleFor("implement", "page-designer");
	const reviewer = roleFor("review", "page-checker");
	const critic = roleFor("critique", reviewer);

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

	const designStep = step("design");
	const advisors =
		options.designProvider === undefined && enabled("design")
			? (designStep?.roles ??
				(designStep?.role
					? [designStep.role]
					: options.experts
							.filter((item) => ![designer, reviewer, critic].includes(item.id))
							.map((item) => item.id)))
			: [];
	if (
		enabled("design") &&
		options.designProvider === undefined &&
		advisors.length === 0
	)
		throw new ExpertConfigurationError("设计阶段没有配置负责设计的专家");
	const activeRoles = new Set([
		...advisors,
		...(enabled("implement") || enabled("refine") ? [designer] : []),
		...(enabled("review") ? [reviewer] : []),
		...(enabled("critique") ? [critic] : []),
	]);
	for (const role of activeRoles) {
		skillNames(expert(role).skills);
		requireDesignTools(expert(role).designTools ?? []);
	}
	for (const configured of options.spec?.steps ?? []) {
		if (!configured.enabled) continue;
		if (configured.skills) skillNames(configured.skills);
		if (configured.role && configured.role !== "router")
			expert(configured.role);
		if (configured.mcp?.length)
			throw new ExpertConfigurationError(
				"当前运行时尚未接入按专家选择 MCP 连接",
			);
	}
	for (const role of activeRoles)
		if (expert(role).mcp.length)
			throw new ExpertConfigurationError(
				`专家「${expert(role).title}」的 MCP 连接尚未接入运行时`,
			);

	function prepare(stepId: string, request: AgentRequest): AgentRequest {
		const configured = step(stepId);
		const role = configured?.role ?? request.role;
		const member =
			role === "router" && !experts.has(role) ? undefined : expert(role);
		const names = skillNames([
			...(member?.skills ?? request.skills ?? []),
			...(configured?.skills ?? []),
		]);
		const sections = [
			...(member ? [`# 专家：${member.title}`, member.brief] : []),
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
			request.prompt,
			...(configured?.instructions?.length
				? ["# 本阶段补充要求", ...configured.instructions]
				: []),
		];
		const model = configured?.model ?? member?.model ?? request.model;
		const thinkingLevel = member?.thinkingLevel ?? request.thinkingLevel;
		const tools = configured?.tools ?? member?.tools ?? request.tools;
		const mcp = configured?.mcp ?? member?.mcp ?? request.mcp ?? [];
		if (mcp.length)
			throw new ExpertConfigurationError(
				"当前运行时尚未接入按专家选择 MCP 连接",
			);
		return {
			...request,
			role,
			prompt: sections.join("\n\n---\n\n"),
			skills: names,
			designTools: member
				? (member.designTools ?? [])
				: (request.designTools ?? []),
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

	/** Built-in checks name responsibility categories; absent specialists route code fixes to the implementer. */
	function repairRole(owner: string | undefined) {
		if (owner && experts.has(owner)) return owner;
		if (
			owner === undefined ||
			[
				"brand-vis",
				"layout",
				"components",
				"adaptation",
				"page-designer",
			].includes(owner)
		)
			return designer;
		if (owner === "page-checker") return reviewer;
		throw new ExpertConfigurationError(`校验结果引用了未配置的专家：${owner}`);
	}

	return {
		designer,
		reviewer,
		critic,
		advisors,
		enabled,
		expert,
		prepare,
		repairRole,
		runtime(
			stepId: string,
			runtime: AgentRuntime,
			onTool: (name: string) => void,
		): AgentRuntime {
			return {
				id: runtime.id,
				async *run(request) {
					for await (const event of runtime.run(prepare(stepId, request))) {
						if (event.type === "tool") onTool(event.name);
						yield event;
					}
				},
			};
		},
	};
}
export type RoleRequests = ReturnType<typeof createRoleRequests>;
