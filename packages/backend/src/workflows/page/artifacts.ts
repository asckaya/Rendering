import type { Tokens } from "../../core/design/design-tokens.ts";
import type { Artifact } from "../../core/run/artifacts.ts";
import { buildReport, renderReportMarkdown } from "../../core/run/report.ts";
import { renderRequirements } from "../../core/run/workspace-files.ts";
import type { ConflictRecord, PageState } from "./state.ts";

/** Delivery assembly: page / tokens / report / conflicts. */
export function buildArtifacts(
	state: PageState,
	tokens: Tokens,
): readonly Artifact[] {
	const report = state.report ?? buildReport(state.findings);

	return [
		{
			name: "requirements.md",
			kind: "markdown",
			contents: renderRequirements(
				state.input,
				Object.values(state.clarifications),
			),
		},
		...(state.previewEntry
			? [
					{
						name: state.previewEntry,
						kind: "html" as const,
						contents: state.html,
					},
				]
			: []),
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
				input: state.input,
				createdAt: new Date().toISOString(),
			}),
		},
	];
}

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
