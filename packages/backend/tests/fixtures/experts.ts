import type { ExpertConfig } from "../../src/core/config/expert-config.ts";

export const PAGE_ROUTE = JSON.stringify({
	kind: "page",
	mode: "create",
	stages: ["discover", "ux", "ui", "implement", "review", "critique", "refine"],
	reason: "完整设计",
});
export const TEST_EXPERTS: readonly ExpertConfig[] = [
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
		skills: ["frontend-design"],
		mcp: [],
		designTools: ["figma", "penpot"],
	},
	{
		id: "page-checker",
		title: "规范检查专家",
		brief:
			"对照结构与品牌规范检查交付物：覆盖度、可访问性、代码质量，逐条给出证据",
		skills: ["accessibility-compliance", "design-system-patterns"],
		mcp: [],
		designTools: ["figma", "penpot"],
	},
];
