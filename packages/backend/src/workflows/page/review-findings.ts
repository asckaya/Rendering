import { z } from "zod";
import type { Finding } from "../../core/run/checks.ts";

const schema = z.object({
	findings: z
		.array(
			z.object({
				level: z.enum(["warn", "fail"]),
				message: z.string().min(1),
				evidence: z.string().min(1),
				owner: z.string().min(1),
			}),
		)
		.max(8),
});
/** An unreadable review is unresolved; never convert prose or silence into a pass. */
export function reviewFindings(
	text: string,
	owners: readonly string[],
): readonly Finding[] {
	let raw: unknown;
	try {
		const object = text.match(/\{[\s\S]*\}/u)?.[0];
		raw = object ? JSON.parse(object) : undefined;
	} catch {
		raw = undefined;
	}
	const result = schema.safeParse(raw);
	if (!result.success)
		return [
			{
				check: "专家复核可用性",
				level: "warn",
				requiresHuman: true,
				message: "复核专家未返回可验证的问题清单，不能认定已通过",
				evidence: text.slice(0, 200) || "空回复",
			},
		];
	if (!result.data.findings.length)
		return [
			{
				check: "专家复核",
				level: "pass",
				message: "复核专家未发现需要修改的问题",
				evidence: "结构化复核清单为空",
			},
		];
	return result.data.findings.map((finding) =>
		owners.includes(finding.owner)
			? { ...finding, check: "专家复核" }
			: {
					...finding,
					check: "专家复核负责人",
					requiresHuman: true,
					message: `复核引用了未配置的负责人：${finding.owner}；${finding.message}`,
				},
	);
}
