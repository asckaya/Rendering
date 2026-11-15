/**
 * Capability registry.
 *
 * The 29 requirements of the request document land here in three states:
 * - implemented: real code that runs
 * - contract: interface contract only, waiting for a client or external system
 * - planned: outlined, not offered yet
 *
 * Interface-layer items (conversation, experts, profile, messages) only expose contracts and data shapes;
 * no UI is written here.
 */
export type CapabilityStatus = "implemented" | "contract" | "planned";

export interface Capability {
	readonly id: string;
	readonly name: string;
	readonly category: string;
	readonly status: CapabilityStatus;
	/** Module or route that implements it; contract entries describe input and output. */
	readonly entry?: string;
	/** Contract description: interface signature or data shape. */
	readonly contract?: string;
	/** What is still missing. */
	readonly gap?: string;
}

export const CAPABILITIES: readonly Capability[] = [
	{
		id: "chat-page",
		name: "对话页面",
		category: "PORTAL",
		status: "contract",
		entry: "POST /runs · GET /runs/:id/events",
		contract: "一次对话 = 一个 run；订阅 SSE 拿进度，POST /runs 提交需求",
		gap: "只做接口，不建页面",
	},
	{
		id: "expert-center",
		name: "专家中心",
		category: "PORTAL",
		status: "contract",
		entry: "GET /experts · GET /skills",
		contract: "{ id, title, brief, skills[], model }[]；申请/额度字段待甲方给",
		gap: "只做接口，不建页面",
	},
	{
		id: "profile",
		name: "个人中心",
		category: "PORTAL",
		status: "planned",
		gap: "依赖账号体系，未接",
	},
	{
		id: "notifications",
		name: "消息中心",
		category: "PORTAL",
		status: "planned",
		gap: "依赖账号体系，未接",
	},
	{
		id: "brand-vis-check",
		name: "品牌视觉 VIS 规范检查",
		category: "专家",
		status: "implemented",
		entry: "workflows/page/checks.ts",
		gap: "Logo / 寰燕 IP 素材检查未做",
	},
	{
		id: "component-assets",
		name: "基础规范及组件资源建设",
		category: "专家",
		status: "implemented",
		entry: "skills/ + core/expert-config.ts",
	},
	{
		id: "ppt-template",
		name: "PPT 套模板",
		category: "专家",
		status: "planned",
		gap: "需要 PPTX 处理库与公司级模板",
	},
	{
		id: "theme-library",
		name: "默认主题库 6 套",
		category: "专家",
		status: "implemented",
		entry: "core/design-tokens.ts（THEMES）",
		gap: "6 套具名主题待按品牌补齐",
	},
	{
		id: "it-design-check",
		name: "IT 系统设计规范检查",
		category: "专家",
		status: "implemented",
		entry: "core/checks.ts（可插拔检查集）",
	},
	{
		id: "foldable",
		name: "跨终端适配（折叠屏）",
		category: "专家",
		status: "contract",
		entry: "core/target.ts（checks 可扩展）",
		contract: "新增断点只需在 TARGET/WIDTHS 增加宽度；折叠屏规格待甲方给",
	},
	{
		id: "orientation",
		name: "横竖屏切换",
		category: "专家",
		status: "planned",
		gap: "需在浏览器校验中加 orientation 模拟",
	},
	{
		id: "font-scale",
		name: "3 种字体大小版本",
		category: "专家",
		status: "implemented",
		entry: "fontScale: sm | md | lg",
	},
	{
		id: "motion-skills",
		name: "10 种交互动效技能",
		category: "专家",
		status: "planned",
		gap: "动效清单与技能目录未建",
	},
	{
		id: "design-tools",
		name: "设计源工具化（Figma / Penpot / OpenDesign）",
		category: "专家",
		status: "implemented",
		entry:
			"core/tools/design-tools.ts · node src/modes/cli/tools.ts <provider> --ref <id>",
		contract:
			"专家用 bash 调用，返回归一化 JSON（颜色/字体/组件）；令牌走环境变量",
		gap: "未用真实 Figma 账号验证，只按 REST 形状对过",
	},
	{
		id: "ui-kits",
		name: "前端框架与组件库建设",
		category: "专家",
		status: "implemented",
		entry: "core/integrations/ui-kits.ts",
		contract: "antd / element-plus / vant / arkui：依赖 + bootstrap + 约束",
	},
	{
		id: "ux-grading",
		name: "资源评估（UX 定级）",
		category: "专家",
		status: "planned",
		gap: "定级量表需甲方定义",
	},
	{
		id: "competitor",
		name: "竞品分析",
		category: "专家",
		status: "contract",
		entry: "workflows/*（预留 role: competitor）",
		contract:
			"输入：需求描述 + 参考产品；输出：{ 产品, 做法, 可借鉴点, 差异 }[]",
		gap: "只留角色位，未实现工作流",
	},
	{
		id: "code-check",
		name: "代码检查",
		category: "专家",
		status: "implemented",
		entry: "verify + verify-browser + refine",
	},
	{
		id: "design-team",
		name: "界面设计专家团",
		category: "专家团",
		status: "implemented",
		entry: "workflows/page",
		contract: "设计源（三专家）→ 实现 → 检查 → 交付",
	},
	{
		id: "mvp-team",
		name: "MVP 开发专家团",
		category: "专家团",
		status: "planned",
		gap: "需第二个工作流（调研 → 架构 → 代码）",
	},
	{
		id: "project-skills",
		name: "10 个项目技能库",
		category: "专家团",
		status: "contract",
		entry: "skillRoots 支持多目录",
		contract: "每个项目一个目录：skills/<项目>/{SKILL.md,references,scripts}",
		gap: "目录结构在，10 个项目的内容未建",
	},
	{
		id: "task-classify",
		name: "任务识别",
		category: "编排总控",
		status: "implemented",
		entry: "workflows/page（classify 步骤）",
	},
	{
		id: "skill-match",
		name: "智能匹配",
		category: "编排总控",
		status: "implemented",
		entry: "core/skill-registry.ts + expert.skills",
		gap: "匹配靠配置，未做语义匹配",
	},
	{
		id: "collab-rules",
		name: "专家协作规则",
		category: "编排总控",
		status: "implemented",
		entry: "core/rules.ts（五层优先级）",
	},
	{
		id: "execution",
		name: "专家执行",
		category: "编排总控",
		status: "implemented",
		entry: "core/orchestrator.ts（parallel / sequential / delegate）",
	},
	{
		id: "result-check",
		name: "结果与检查（含冲突处理）",
		category: "编排总控",
		status: "implemented",
		entry: "refine + artifacts/conflicts.md",
		contract: "每轮返工记录 { round, owner, issues, resolution }",
	},
	{
		id: "demand-routing",
		name: "需求分流",
		category: "平台",
		status: "planned",
		gap: "Jira / 邮件 / MUC 对接未做",
	},
	{
		id: "demand-parsing",
		name: "需求解析（JEV 模型）",
		category: "平台",
		status: "planned",
		gap: "提取与拆解规则未定义",
	},
	{
		id: "third-party-docs",
		name: "第三方工具支持（WPS 云等）",
		category: "平台",
		status: "planned",
		gap: "未接",
	},
	{
		id: "semantic-tags",
		name: "业务语义标签",
		category: "平台",
		status: "planned",
		gap: "语义库与升级机制未建",
	},
];

export function capabilitiesByStatus(): Readonly<
	Record<CapabilityStatus, readonly Capability[]>
> {
	return {
		implemented: CAPABILITIES.filter((item) => item.status === "implemented"),
		contract: CAPABILITIES.filter((item) => item.status === "contract"),
		planned: CAPABILITIES.filter((item) => item.status === "planned"),
	};
}

export function capabilitySummary(): {
	implemented: number;
	contract: number;
	planned: number;
} {
	const grouped = capabilitiesByStatus();
	return {
		implemented: grouped.implemented.length,
		contract: grouped.contract.length,
		planned: grouped.planned.length,
	};
}
