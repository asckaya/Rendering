/** Thinking level, matching pi's values. */
export type ThinkLevel = "off" | "minimal" | "low" | "medium" | "high";

/** Configurable description of one expert: skills, MCP, tools and thinking level are all separate. */
export interface ExpertConfig {
	/** Stable id, present in events, logs and artifacts. */
	readonly id: string;
	readonly title: string;
	/** Role description for the model, one or two sentences. */
	readonly brief: string;
	/** Allowed skill names (from the skills directory). */
	readonly skills: readonly string[];
	/** Allowed MCP server names (keys in mcp.json). */
	readonly mcp: readonly string[];
	/**
	 * Design tools this expert may use (see core/tools/design-tools.ts).
	 * Distinct from the runtime tool whitelist: this says which design sources it may query.
	 */
	readonly designTools?: readonly string[] | undefined;
	/** Tool whitelist; empty follows the runtime default. */
	/** Model alias from the model registry; empty uses the default model. */
	readonly model?: string | undefined;
	readonly tools?: readonly string[] | undefined;
	readonly thinkingLevel?: ThinkLevel | undefined;
}

export const DEFAULT_EXPERTS: readonly ExpertConfig[] = [
	{
		id: "brand-vis",
		title: "品牌VIS规范专家",
		brief:
			"把品牌 VIS 与 IT 设计规范落成可执行约束：标准色、字体层级、素材用法、禁用项",
		skills: ["extract-design-system", "frontend-design"],
		mcp: [],
		// Design sources it may read; credentials and self-hosted URLs still come from the user.
		designTools: ["figma", "penpot"],
	},
	{
		id: "layout",
		title: "布局专家",
		brief:
			"决定页面区块顺序与断点策略：首屏放什么、区块怎么排、1440/768/375 各自怎么变",
		skills: ["frontend-design"],
		mcp: [],
	},
	{
		id: "components",
		title: "组件与文案专家",
		brief: "决定用哪些组件、各出现几次，并给出可以直接上屏的文案",
		skills: ["frontend-design"],
		mcp: [],
	},
	{
		id: "adaptation",
		title: "适配与无障碍专家",
		brief:
			"负责明暗双模式、1440/768/375 断点与折叠屏、横竖屏、字号档位、对比度与键盘可达",
		skills: ["frontend-design", "webapp-testing"],
		mcp: [],
	},
	{
		id: "page-designer",
		title: "生成设计页面专家",
		brief: "基于规范生成页面代码：信息架构、首屏、区块装配、多端适配",
		skills: ["web-artifacts-builder", "frontend-design"],
		mcp: [],
		// Implementation usually follows the client's board structure.
		designTools: ["figma", "penpot"],
	},
	{
		id: "page-checker",
		title: "规范检查专家",
		brief:
			"对照品牌与组件规范检查交付物：覆盖度、流程完整性、代码质量，列出问题",
		skills: ["webapp-testing"],
		mcp: [],
		// Review compares components and spacing against the client's design file.
		designTools: ["figma", "penpot"],
	},
];
