import type { AmendmentPolicy } from "../../core/run/amendment.ts";

/**
 * Page-specific wording and stage selection. This stays beside the page workflow so the generic
 * question service never learns Chinese product labels.
 */
export const PAGE_AMENDMENT_POLICY: AmendmentPolicy = {
	modifyActions: ["修改方案"],
	repairActions: ["继续修复"],
	scope: {
		业务: "business",
		品牌: "brand",
		结构: "ux",
		视觉: "ui",
		页面代码: "implement",
	},
	fallback: ["ux"],
	refine: ["refine"],
};

export const PAGE_DEFAULT_SCOPE = "结构";
