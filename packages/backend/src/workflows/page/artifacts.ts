import type { Tokens } from "../../core/design/design-tokens";
import type { Artifact } from "../../core/run/artifacts";
import { buildReport, renderReportMarkdown } from "../../core/run/report";
import type { ConflictRecord, PageState } from "./state";

/** Delivery assembly: page / tokens / report / conflicts. */
export function buildArtifacts(
	state: PageState,
	tokens: Tokens,
): readonly Artifact[] {
	const report = state.report ?? buildReport(state.findings);

	return [
		{ name: "page.html", kind: "html", contents: state.html },
		{
			name: "tokens.json",
			kind: "json",
			contents: `${JSON.stringify(tokens, null, 2)}\n`,
		},
		{
			name: "report.md",
			kind: "markdown",
			contents: renderReportMarkdown(report, {
				title: "页面交付检查",
				input: state.taskKind,
				createdAt: new Date().toISOString(),
			}),
		},
	];
}

/** Decide whether this is a complete document; only a fragment needs the template fallback. */
export function renderConflicts(conflicts: readonly ConflictRecord[]): string {
	const lines = ["# 冲突处理记录", ""];

	for (const record of conflicts) {
		lines.push(
			`## 第 ${record.round} 轮 · ${record.owner} · ${record.resolution}`,
		);
		for (const issue of record.issues) lines.push(`- ${issue}`);
		lines.push("");
	}

	return lines.join("\n");
}
