import type { Finding, Level } from "./checks.ts";

export interface Summary {
	readonly pass: number;
	readonly warn: number;
	readonly fail: number;
}

export interface Report {
	readonly findings: readonly Finding[];
	readonly summary: Summary;
	readonly ok: boolean;
}

export function summarize(findings: readonly Finding[]): Summary {
	const count = (level: Level): number =>
		findings.filter((finding) => finding.level === level).length;
	return { pass: count("pass"), warn: count("warn"), fail: count("fail") };
}

export function buildReport(findings: readonly Finding[]): Report {
	const summary = summarize(findings);
	return { findings, summary, ok: summary.fail === 0 };
}

const MARK: Record<Level, string> = {
	pass: "PASS",
	warn: "WARN",
	fail: "FAIL",
};

export function renderReportMarkdown(
	report: Report,
	meta: {
		readonly title: string;
		readonly input: string;
		readonly createdAt: string;
	},
): string {
	const lines = [
		`# ${meta.title}`,
		"",
		`- 需求：${meta.input}`,
		`- 生成时间：${meta.createdAt}`,
		`- 结论：${report.ok ? "可交付" : "需修改"}（通过 ${report.summary.pass} · 待确认 ${report.summary.warn} · 未通过 ${report.summary.fail}）`,
		"",
		"| 结果 | 检查项 | 说明 | 依据 |",
		"| --- | --- | --- | --- |",
	];

	for (const finding of report.findings) {
		lines.push(
			`| ${MARK[finding.level]} | ${finding.check} | ${finding.message} | ${finding.evidence ?? "—"} |`,
		);
	}

	return `${lines.join("\n")}\n`;
}
