import { describe, expect, it } from "bun:test";
import { reviewFindings } from "../src/workflows/page/review-findings.ts";

describe("review gate", () => {
	const owners = ["page-designer"];
	const item = {
		owner: "page-designer",
		level: "fail" as const,
		message: "无法提交",
		evidence: "按钮没有响应",
	};
	it("preserves evidence and the declared severity", () => {
		const findings = reviewFindings(
			JSON.stringify({ findings: [item, { ...item, level: "warn" }] }),
			owners,
		);
		expect(findings).toEqual([
			{ ...item, check: "专家复核" },
			{ ...item, level: "warn", check: "专家复核" },
		]);
	});
	it.each([
		"",
		"没有问题",
		"这不是【必须改】",
		'文字 {"findings":[]}',
		JSON.stringify({ findings: [item, item, item, item] }),
	])("requires confirmation for unusable reports: %s", (text) => {
		expect(reviewFindings(text, owners)).toMatchObject([
			{ level: "warn", requiresHuman: true },
		]);
	});
	it("accepts an explicit empty result and flags unknown owners", () => {
		expect(reviewFindings('{"findings":[]}', owners)).toMatchObject([
			{ level: "pass" },
		]);
		expect(
			reviewFindings(JSON.stringify({ findings: [item] }), ["other"]),
		).toMatchObject([{ requiresHuman: true }]);
	});
});
