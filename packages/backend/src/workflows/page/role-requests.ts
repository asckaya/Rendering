import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type {
	AgentRequest,
	AgentRuntime,
} from "../../core/agents/agent-runtime.ts";
import type { ExpertConfig } from "../../core/config/expert-config.ts";
import {
	type DesignSystem,
	designSystemContext,
	designSystemImplementationContext,
} from "../../core/design/design-system.ts";
import {
	describeTools,
	requireDesignTools,
} from "../../core/design/tools/design-tools.ts";
import type { StepEvent } from "../../core/run/event-bus.ts";
import { skillContractContext } from "../../core/skills/skill-contracts.ts";
import { skillAppliesTo } from "../../core/skills/skill-registry.ts";
import type { PageWorkflowOptions } from "./options.ts";
import type { Stage } from "./prompts.ts";

/** Soft stage contracts; scheduler budgets and durable human gates are separate concerns. */
const HANDOFF_GUIDANCE: Readonly<Record<string, string>> = {
	ux: "用文字线框或区域表表达主任务、各区块关系、控件与窄屏取舍。引用已有资料，保留已确认功能。交接完成后结束本阶段，不编写实现代码。",
	ui: "沿用 UX 决策，集中交接视觉重点、资产引用、组件状态和桌面手机的验收要点。检索限于本轮提供的素材和参考，不重复抄录完整结构或规范。",
	implement:
		"按已确认需求与设计交接实现。写页面前先读本轮注入/指定的设计系统与组件库资料；有匹配组件时必须复用其 markup、样式和行为（单文件交付按组件库说明内联样式与初始化脚本）。已确认的品牌条款和项目组件规范优先于通用审美建议。完成一次语法检查后，使用平台 browser_* 工具走完关键路径并交接，平台随后统一执行检查；不要重复安装或循环执行同一自检。发现新问题明确记录，不得为赶进度省略已确认功能。",
	review:
		"先读取存在的自动检查结果，补充需求覆盖与设计判断；只报告最重要的三到五项，标明严重程度、证据、负责人和验收方式，不重复实现专家已验证且没有变化的检查，不修改页面。必要时用平台浏览器工具复核具体交互。",
	refine:
		"只修改分配到的具体问题及受影响区块；不重做整页，不重新生成长篇设计文档，不自行增加返工轮次。资源检索限定在本轮工作区；字体优先复用现有 assets/fonts 或已有字体包。缺少资源时明确记录缺口，不用重复搜索代替交接。",
};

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

	function stageSkills(stepId: string, role: string) {
		const configured = step(stepId);
		return skillNames([
			...(experts.get(configured?.role ?? role)?.skills ?? []),
			...(configured?.skills ?? []),
			...(options.matchedSkills?.(stepId) ?? []),
		]).filter((name) => {
			const skill = skills.get(name);
			if (!skill) throw new ExpertConfigurationError(`技能不存在：${name}`);
			return skillAppliesTo(skill, options.designSystem);
		});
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
		// The router is a plain call: no expert, no skills, no tools, no persona.
		const isRouter = role === "router";
		const member = isRouter && !experts.has(role) ? undefined : expert(role);
		const names = isRouter ? [] : stageSkills(stepId, role);
		// A saved derivative inherits its source's contract even when it is the only selected skill.
		const contractNames = new Set(names);
		for (const name of names) {
			const lineage = new Set<string>();
			let current: string | undefined = name;
			while (current) {
				if (lineage.has(current))
					throw new ExpertConfigurationError(
						`技能派生关系存在循环：${current}`,
					);
				lineage.add(current);
				contractNames.add(current);
				current = skills.get(current)?.meta.metadata?.["derived-from"];
			}
		}
		const brandContext =
			member && designSystem
				? designSystemContext(designSystem, member.id)
				: undefined;
		const implementationContext =
			member && designSystem
				? designSystemImplementationContext(designSystem, member.id)
				: undefined;
		const sections = [
			...(implementationContext === undefined ? [] : [implementationContext]),
			...(brandContext && !request.prompt.includes(brandContext)
				? [brandContext]
				: []),
			...(options.contracts
				? [skillContractContext(options.contracts, [...contractNames])]
				: []),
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
			...(requirements ? [requirements] : []),
			...(member && HANDOFF_GUIDANCE[stepId]
				? ["# 执行与交接约定", HANDOFF_GUIDANCE[stepId] ?? ""]
				: []),
			request.prompt,
			...(configured?.instructions?.length
				? ["# 本阶段补充要求", ...configured.instructions]
				: []),
		];
		const model = configured?.model ?? member?.model ?? request.model;
		const thinkingLevel = member?.thinkingLevel ?? request.thinkingLevel;
		const tools = isRouter
			? []
			: request.readOnly
				? ["read"]
				: (configured?.tools ?? member?.tools ?? request.tools);
		const mcp = isRouter
			? []
			: (configured?.mcp ?? member?.mcp ?? request.mcp ?? []);
		const readRoots = isRouter
			? []
			: [
					...(designSystem === undefined ? [] : [designSystem.dir]),
					...names.flatMap((name) => {
						const skill = skills.get(name);
						return skill === undefined ? [] : [skill.dir];
					}),
					...(options.standardsRoot === undefined
						? []
						: [options.standardsRoot]),
				];
		return {
			...request,
			role,
			prompt: sections
				.filter((section) => section.length > 0)
				.join("\n\n---\n\n"),
			skills: names,
			designTools: isRouter
				? []
				: request.readOnly
					? []
					: (member?.designTools ?? []),
			...(options.designProvider?.baseUrl
				? {
						designToolBaseUrls: {
							[options.designProvider.id]: options.designProvider.baseUrl,
						},
					}
				: {}),
			mcp: isRouter || request.readOnly ? [] : mcp,
			...(readRoots.length === 0 ? {} : { readRoots }),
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
		stageSkills,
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
				...(runtime.canReadImages
					? {
							canReadImages: (alias?: string) => {
								const configured = step(stepId);
								const member = experts.get(
									configured?.role ??
										roleFor(
											stepId,
											stepId === "review" || stepId === "refine"
												? reviewer
												: stepId,
										),
								);
								return (
									runtime.canReadImages?.(
										alias ?? configured?.model ?? member?.model,
									) ?? Promise.resolve(false)
								);
							},
						}
					: {}),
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
					const browserReady = prepared.tools?.includes("browser") === true;
					const environment = [
						`当前任务工作目录（所有相对路径均基于此目录）：${prepared.cwd}`,
						"需求文件：brief.md；设计文件：design/ux.md、design/ui.md（仅在对应阶段已产出时存在）。文件缺失请报告；设计系统与技能资料已随上下文提供。",
						"临时文件、脚本和截图放在当前任务目录内（如 .tmp/、review/）；所有写入限定在当前任务目录。",
						...(browserReady
							? [
									`平台浏览器工具已就绪（mcp__playwright__browser_*）：static-html 页面打开 ${pathToFileURL(join(prepared.cwd, "dist/index.html")).href}，其他产物打开构建后的本地页面；关键路径自检直接使用 browser_* 工具，无需安装或另写浏览器脚本。`,
								]
							: []),
					].join("\n");
					prepared.prompt = `${environment}\n\n${prepared.prompt}`;
					for await (const event of runtime.run(prepared)) {
						if (event.type === "thinking")
							publish({ type: "agent:thinking", text: event.text });
						else if (event.type === "tool")
							publish({
								type: "agent:tool",
								name: event.name,
								...(event.callId === undefined ? {} : { callId: event.callId }),
								...(event.phase === undefined ? {} : { phase: event.phase }),
								...(event.startedAt === undefined
									? {}
									: { startedAt: event.startedAt }),
								...(event.durationMs === undefined
									? {}
									: { durationMs: event.durationMs }),
								...(event.target === undefined ? {} : { target: event.target }),
								...(event.ok === undefined ? {} : { ok: event.ok }),
								...(event.input === undefined ? {} : { input: event.input }),
								...(event.output === undefined ? {} : { output: event.output }),
								...(event.inputTruncated === true
									? { inputTruncated: true }
									: {}),
								...(event.outputTruncated === true
									? { outputTruncated: true }
									: {}),
							});
						else if (event.type === "turn")
							publish({
								type: "agent:turn",
								stopReason: event.stopReason,
								...(event.model === undefined ? {} : { model: event.model }),
								...(event.provider === undefined
									? {}
									: { provider: event.provider }),
								...(event.thinking === undefined
									? {}
									: { thinking: event.thinking }),
								...(event.text === undefined ? {} : { text: event.text }),
								input: event.input,
								output: event.output,
								cacheRead: event.cacheRead,
								cacheWrite: event.cacheWrite,
								cacheWrite1h: event.cacheWrite1h,
								reasoning: event.reasoning,
								imageOutput: event.imageOutput,
								totalTokens: event.totalTokens,
								...(event.cost === undefined ? {} : { cost: event.cost }),
							});
						yield event;
					}
				},
			};
		},
	};
}
export type RoleRequests = ReturnType<typeof createRoleRequests>;
