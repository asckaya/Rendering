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
	const scenarios = [
		{
			match: /航班动态|航班状态|延误|flight status|flight tracking/iu,
			task: "航班动态与时间变化",
			style: "Data-Dense Dashboard operational status timeline clear hierarchy",
			ux: "status indicators not color alone real time feedback timestamp",
		},
		{
			match: /商城|购物|商品|卖品|commerce|shopping/iu,
			task: "商品浏览与购物袋",
			style: "E-Commerce product photography catalog grid",
			ux: "shopping cart quantity total price add feedback",
		},
		{
			match: /甘特|调度|机位|gantt|scheduling/iu,
			task: "调度时间轴与冲突",
			style: "Data-Dense Dashboard timeline scheduling",
			ux: "horizontal scroll keyboard navigation status color",
		},
		{
			match: /订票|预订|查票|booking|reservation/iu,
			task: "预订查询与日期选择",
			style: "Minimalism Swiss Style booking form clear hierarchy",
			ux: "date picker form validation error recovery",
		},
		{
			match: /看板|仪表盘|图表|趋势|统计|dashboard|chart|trend/iu,
			task: "数据比较与趋势",
			style: "Data-Dense Dashboard charts comparison",
			ux: "chart accessibility data labels",
		},
	];
	const scenario = scenarios.find(({ match }) => match.test(requirements));
	const context = scenario?.task ?? requirements.slice(0, 180);
	const chart = scenario?.task === "数据比较与趋势";
	const queries = [
		["style", scenario?.style ?? requirements.slice(0, 300)],
		[
			chart ? "chart" : "ux",
			chart
				? /趋势|时序|逐日|逐月|trend/iu.test(requirements)
					? "time series compare trends line chart"
					: "compare categories ranking bar chart"
				: (scenario?.ux ?? requirements.slice(0, 300)),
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
				`检索问题：${query}`,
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
		`本页设计问题：${context}`,
		"在 design/ui.md 标出采用的建议、对应区块和具体取舍；不适用的结果说明原因。",
		...sections.filter((section) => section.length > 0),
	].join("\n\n");
}
