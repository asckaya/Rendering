/**
 * Capability registry.
 *
 * The 34 requirement lines of the request sheet land here in three states:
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
		id: "visual-standards-check",
		name: "视觉规范检查",
		category: "专家",
		status: "implemented",
		entry:
			"config/standards/*.json · core/design/it-spec.ts · core/infra/browser-checks.ts",
		gap: "Logo / 寰燕 IP 素材文件未入库，尺寸与留白规则无法判定",
	},
	{
		id: "component-assets",
		name: "基础规范及组件资源建设",
		category: "专家",
		status: "implemented",
		entry: "config/skills/ + core/config/expert-config.ts",
		gap: "技能可复用；东航组件资产与示例仍未入库",
	},
	{
		id: "ppt-template",
		name: "PPT 套模板",
		category: "专家",
		status: "implemented",
		entry:
			"config/workflows/documents.yaml · core/documents/pptx.ts · config/ppt-templates/eastern.json（taskType=document/competitive）",
		gap: "已生成可编辑文本/形状 PPTX 并支持 Word→PPT；内置模板配色来自东航品牌令牌，正式公司级 .potx 母版与版式资源待甲方提供后接入",
	},
	{
		id: "theme-library",
		name: "默认主题库 6 套",
		category: "专家",
		status: "implemented",
		entry: "core/design/design-tokens.ts（THEMES）+ theme-factory 技能",
		gap: "6 套色系已在；字体与圆角随主题联动仍缺",
	},
	{
		id: "it-design-check",
		name: "IT 系统设计规范检查",
		category: "专家",
		status: "implemented",
		entry: "config/standards/*.json（可配置检查包）+ axe-core",
		gap: "甲方 IT 规范未提供，字号/圆角规则标记为 provisional，只报警告",
	},
	{
		id: "foldable",
		name: "跨终端适配（折叠屏）",
		category: "专家",
		status: "implemented",
		entry: "core/design/devices.ts · browser-checks（CDP 铰链 + 姿态模拟）",
		gap: "设备档来自 Chrome 预设；折叠屏铰链位置待甲方规格确认",
	},
	{
		id: "orientation",
		name: "横竖屏切换",
		category: "专家",
		status: "implemented",
		entry: "browser-checks（每个非桌面档双向旋转后复检溢出）",
	},
	{
		id: "font-scale",
		name: "3 种字体大小版本",
		category: "专家",
		status: "implemented",
		entry:
			"core/design/type-scale.ts；项目内 font-tiers.json 可独立覆盖，字号用 rem + 倍率",
		gap: "客户端尚无档位编辑器，只能改文件",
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
		entry: "core/design/tools/pi-design-tools.ts · design_<provider>",
		contract:
			"专家用 bash 调用，返回归一化 JSON（颜色/字体/组件）；令牌走环境变量",
		gap: "未用真实 Figma 账号验证，只按 REST 形状对过",
	},
	{
		id: "ui-kits",
		name: "前端框架与组件库建设",
		category: "专家",
		status: "implemented",
		entry: "core/design/integrations/ui-kits.ts",
		gap: "只有依赖与约束，缺组件文档与代码样例",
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
		status: "implemented",
		entry:
			"config/workflows/documents.yaml · workflows/documents/index.ts · config/skills/ceair-competitive-analysis（taskType=competitive）",
		contract:
			"输入：需求描述 + 参考资料；输出：competitive-analysis.{md,json,pptx}，逐项含 产品/做法/可借鉴·需调整·不适用/理由/优先级/适用条件/来源/待确认",
		gap: "竞品事实只来自本轮用户提供资料或可核实来源，离线环境不联网抓取竞品；真实企业竞品案例与正式公司级 PPT 模板仍需甲方提供",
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
		entry:
			"workflows/page（classify 步骤，路由规划阶段子集）· workflows/documents（taskType=requirements/competitive/document）",
		gap: "需求/竞品/文档任务通过工作台任务类型或 documents 编排单独发起；page 内的 classify 结果仍只规划阶段子集，不会在页面工作流中自动切换插件",
	},
	{
		id: "skill-match",
		name: "智能匹配",
		category: "编排总控",
		status: "implemented",
		entry:
			"workflows/page/prompts.ts（路由从真实技能目录选，matching.md 留痕）",
		gap: "选择依赖模型判断；每阶段上限在 config/policies/skill-matching.yaml",
	},
	{
		id: "collab-rules",
		name: "专家协作规则",
		category: "编排总控",
		status: "implemented",
		entry: "core/config/rule-resolver.ts（优先级分层 + 禁止项）",
		gap: "基础/项目/策略三层；继承与定制项目优先级还没有独立层",
	},
	{
		id: "execution",
		name: "专家执行",
		category: "编排总控",
		status: "implemented",
		entry: "workflows/page/role-requests.ts（按阶段解析专家与技能）",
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
		id: "element-inspector",
		name: "内置浏览器 · 元素检查 · AI 修改",
		category: "PORTAL",
		status: "implemented",
		entry: "ArtifactPane（隔离 iframe + 圈选 + data-ui-id）+ rework 步骤",
		gap: "没有选区级局部改写：改动走下一轮整页生成",
	},
	{
		id: "attachments",
		name: "对话框上传附件",
		category: "PORTAL",
		status: "implemented",
		entry: "services/task-attachments.ts + POST /attachments + Composer",
		gap: "支持 PDF 文字、Word(.docx)、HTML 和文本附件及会话继承；扫描件 OCR、图片理解和 ZIP 尚未实现",
	},
	{
		id: "delivery-center",
		name: "交付中心",
		category: "PORTAL",
		status: "planned",
		gap: "交付物按单轮任务查看，没有跨任务的交付列表",
	},
	{
		id: "apply-quota",
		name: "专家申请与额度",
		category: "PORTAL",
		status: "planned",
		gap: "专家页是编辑器，不是可申请目录；额度字段待甲方给",
	},
	{
		id: "account-scope",
		name: "账号权限与可用范围",
		category: "PORTAL",
		status: "planned",
		gap: "没有账号体系，权限范围无从挂载",
	},
	{
		id: "design-knowledge",
		name: "设计知识库（本地版）",
		category: "平台",
		status: "implemented",
		entry:
			"core/knowledge/ · services/knowledge-service.ts · core/agents/knowledge-tool.ts · modes/http/routes.ts(/knowledge*) · apps/web/src/components/KnowledgePanel.tsx",
		gap: "当前为工作区 SQLite FTS5 关键词检索 + 版本发布/回滚 + 项目可见性 + 运行级版本快照；PostgreSQL/pgvector 多模态向量、OCR、RRF 融合、Skill 引用登记与规范同步更新/回滚、项目成员级权限仍待实现",
	},
	{
		id: "demand-routing",
		name: "需求分流",
		category: "平台",
		status: "implemented",
		entry:
			"config/policies/demand-routing.yaml · core/routing/demand-routing.ts · core/routing/handoff.ts",
		gap: "Jira 走 jira.js（Cloud/DC）；质效后台无公开接口；MUC 用通用 webhook，未配置时只出转派单",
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
		status: "implemented",
		entry: "config/ontology/*.yaml · services/skill-assistant-service.ts",
		gap: "本体仅用于 Skill 更新定位、影响分析和审阅后撤回；企业词典、概念管理及审批发布仍需补齐",
	},
];

function capabilitiesByStatus(): Readonly<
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
