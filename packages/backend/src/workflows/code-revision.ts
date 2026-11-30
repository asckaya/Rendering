import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import { DEFAULT_DEVICES } from "../core/design/devices.ts";
import { DEFAULT_TIERS, rampPixels } from "../core/design/type-scale.ts";
import { runBrowserChecks } from "../core/infra/browser-checks.ts";
import type { Artifact } from "../core/run/artifacts.ts";
import { buildReport, renderReportMarkdown } from "../core/run/report.ts";
import { defineWorkflow } from "../core/run/workflow.ts";
import { step } from "../core/run/workflow-step.ts";
import { initialPageState, type PageState } from "./page/state.ts";

/** A human-authored source revision: real checks and delivery, no model or expert claims. */
export function codeRevisionWorkflow(input: {
	browserExecutable?: string;
	parentRunId: string;
	files: readonly Artifact[];
	parentTokens: Uint8Array;
}) {
	const tokens = z
		.object({
			color: z.record(z.string(), z.string()),
			font: z.record(z.string(), z.string()),
			radius: z.record(z.string(), z.string()),
			space: z.record(z.string(), z.string()),
		})
		.parse(JSON.parse(Buffer.from(input.parentTokens).toString("utf8")));
	return defineWorkflow<PageState>({
		id: "code-revision",
		title: "代码修订与浏览器验收",
		init: initialPageState,
		steps: [
			step(
				"apply-source",
				"应用已编写的代码修订",
				async ({ state, workspace }) => {
					for (const file of input.files) {
						const path = join(
							workspace,
							file.name === "page.html" ? "index.html" : file.name,
						);
						await mkdir(dirname(path), { recursive: true });
						await writeFile(path, file.contents);
						if (file.name === "page.html") {
							if (typeof file.contents !== "string")
								throw new Error("页面源码必须是文本");
							state.html = file.contents;
						}
					}
					state.effectiveTokens = tokens;
				},
			),
			step(
				"verify-browser",
				"浏览器实测代码修订",
				async ({ state, workspace, signal }) => {
					signal.throwIfAborted();
					state.findings = await runBrowserChecks({
						...(input.browserExecutable
							? { browserExecutable: input.browserExecutable }
							: {}),
						root: workspace,
						entry: "index.html",
						primaryColor: tokens.color["brand-primary"] ?? "",
						devices: DEFAULT_DEVICES,
						tokens: tokens,
						ramp: rampPixels(DEFAULT_TIERS.md),
					});
					signal.throwIfAborted();
					state.report = buildReport(state.findings);
				},
			),
			step("deliver", "保存修订版与真实验收结果", async ({ state }) => {
				if (!state.report) throw new Error("代码修订缺少验收结果");
				state.artifacts = [
					...input.files,
					{ name: "requirements.md", kind: "markdown", contents: state.input },
					{
						name: "tokens.json",
						kind: "json",
						contents: JSON.stringify(tokens, null, 2),
					},
					{
						name: "revision.json",
						kind: "json",
						contents: JSON.stringify({
							parentRunId: input.parentRunId,
							method: "manual-code-revision",
							modelCalls: 0,
						}),
					},
					{
						name: "report.md",
						kind: "markdown",
						contents: renderReportMarkdown(state.report, {
							title: "代码修订验收",
							input: state.input,
							createdAt: new Date().toISOString(),
						}),
					},
				];
			}),
		],
	});
}
