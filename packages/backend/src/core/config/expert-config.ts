/** Thinking level, matching pi's values. */
export type ThinkLevel = "off" | "minimal" | "low" | "medium" | "high";

/** Configurable description of one expert: skills, MCP, tools and thinking level are all separate. */
export interface ExpertConfig {
	/** Stable id, present in events, logs and artifacts; also the profile directory name. */
	readonly id: string;
	readonly title: string;
	/** One-line summary for lists and the ledger. The full role contract is `instructions`. */
	readonly brief: string;
	/** Role contract from `config/experts/<id>/AGENTS.md`; empty means the brief is all there is. */
	readonly instructions?: string | undefined;
	/** Allowed skill names (from the skills directory). */
	readonly skills: readonly string[];
	/** Allowed MCP server names (keys in `mcp.json`). */
	readonly mcp: readonly string[];
	/**
	 * Design tools this expert may use (see core/tools/design-tools.ts).
	 * Distinct from the runtime tool whitelist: this says which design sources it may query.
	 */
	readonly designTools?: readonly string[] | undefined;
	/** Tool whitelist; empty follows the runtime default. */
	readonly tools?: readonly string[] | undefined;
	/** Model alias from the model registry; empty uses the default model. */
	readonly model?: string | undefined;
	readonly thinkingLevel?: ThinkLevel | undefined;
}

/**
 * Fallback roster, used when the configuration file lists no experts.
 *
 * Two stages own the design: `ux` decides structure and flow, `ui` turns that into a visual system.
 * Implementation and review stay separate so a run always has a writer and a critic.
 */
export const DEFAULT_EXPERTS: readonly ExpertConfig[] = [
	{
		id: "ux",
		title: "UX 结构与流程专家",
		brief:
			"决定页面结构：目标用户与主任务、信息架构、关键流程与状态、区块顺序与断点取舍",
		skills: ["information-architecture", "user-flow-diagram", "wireframe-spec"],
		mcp: [],
		// Structure usually follows the client's board: read it instead of guessing screens.
		designTools: ["figma", "penpot"],
	},
	{
		id: "ui",
		title: "UI 视觉专家",
		brief:
			"把结构细化成视觉系统：颜色、字体、间距、组件规格、视觉层级与明暗两套取值",
		skills: ["visual-design-foundations", "layout-grid", "frontend-design"],
		mcp: [],
		designTools: ["figma", "penpot"],
	},
	{
		id: "page-designer",
		title: "页面实现专家",
		brief: "按设计源生成页面代码：语义结构、设计令牌、多端适配与真实状态",
		skills: ["web-artifacts-builder", "frontend-design"],
		mcp: [],
		designTools: ["figma", "penpot"],
	},
	{
		id: "page-checker",
		title: "规范检查专家",
		brief:
			"对照结构与品牌规范检查交付物：覆盖度、可访问性、代码质量，逐条给出证据",
		skills: ["webapp-testing"],
		mcp: [],
		designTools: ["figma", "penpot"],
	},
];
