import { describe, expect, it } from "bun:test";
import { reviewFindings } from "../src/workflows/page/steps.ts";

describe("reviewFindings", () => {
	it("turns must-fix lines into blocking findings and drops suggestions", () => {
		const document = [
			"## 最该改的问题（按影响排序）",
			"",
			"1. **【必须改】交付页面内容完全错误。** → 证据：`dist/index.html:5`",
			"2. **【建议改】可以把卡片圆角统一到 8px。**",
			"3. 【必须改】机票查询表单缺失，主任务走不通。",
		].join("\n");

		const findings = reviewFindings(document, "page-designer");

		expect(findings.map((finding) => finding.level)).toEqual(["fail", "fail"]);
		expect(findings[0]?.message).toContain("交付页面内容完全错误");
		expect(findings[0]?.message.startsWith("1.")).toBe(false);
		expect(findings[1]?.message).toContain("机票查询表单缺失");
		expect(findings.every((finding) => finding.owner === "page-designer")).toBe(
			true,
		);
	});

	it("reports nothing when the reviewer only lists suggestions", () => {
		const findings = reviewFindings(
			"## 最该改的问题\n1. 【建议改】统一图标线性风格。",
			"page-designer",
		);

		expect(findings).toEqual([]);
	});
});
