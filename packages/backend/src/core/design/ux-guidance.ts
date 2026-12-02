import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import type { Skill } from "../skills/skill-registry.ts";

const execute = promisify(execFile);
const adviceSchema = z.array(z.record(z.string(), z.string())).max(2);

export async function uxGuidance(
	skill: Skill,
	requirements: string,
	signal: AbortSignal,
): Promise<string> {
	const script = join(skill.dir, "scripts", "advise.py");
	const dashboard = /看板|仪表盘|图表|趋势|统计|dashboard|chart|trend/iu.test(
		requirements,
	);
	const chartType = /趋势|时序|逐日|逐月|trend|time.series/iu.test(requirements)
		? "time series compare two trends line chart"
		: "compare discrete categories magnitude ranking bar chart";
	const queries = [
		[
			"style",
			dashboard
				? "enterprise dashboard grid clear visual hierarchy"
				: "enterprise application clear visual hierarchy responsive layout",
		],
		[
			dashboard ? "chart" : "ux",
			dashboard
				? chartType
				: "keyboard focus form validation interaction error",
		],
	] as const;

	const sections = await Promise.all(
		queries.map(async ([domain, query]) => {
			const { stdout } = await execute(
				"python3",
				["-B", script, "--domain", domain, query],
				{ signal, maxBuffer: 32_768, encoding: "utf8" },
			);
			const rows = adviceSchema.parse(JSON.parse(stdout));
			if (rows.length === 0) return "";
			return [
				`## ${domain}`,
				...rows.map((row) =>
					[
						...Object.entries(row).map(
							([label, value]) => `- ${label}：${value}`,
						),
						"",
					].join("\n"),
				),
			].join("\n");
		}),
	);
	return [
		"# UI UX Pro Max 视觉参考",
		"仅用于补充视觉决策。需求、品牌设计系统、已确认结构和项目组件优先。",
		...sections.filter((section) => section.length > 0),
	].join("\n\n");
}
