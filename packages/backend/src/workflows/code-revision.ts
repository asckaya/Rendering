import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import { DEFAULT_DEVICES } from "../core/design/devices.ts";
import { DEFAULT_TIERS, rampPixels } from "../core/design/type-scale.ts";
import { annotateHtmlAnchors } from "../core/design/ui-anchor.ts";
import { runBrowserChecks } from "../core/infra/browser-checks.ts";
import type { Artifact } from "../core/run/artifacts.ts";
import { buildReport, renderReportMarkdown } from "../core/run/report.ts";
import { defineWorkflow } from "../core/run/workflow.ts";
import { defineWorkflowPlugin } from "../core/run/workflow-plugin.ts";
import { step } from "../core/run/workflow-step.ts";
import { initialPageState, type PageState } from "./page/state.ts";

/** A human-authored source revision: real checks and delivery, no model or expert claims. */
function codeRevisionWorkflow(input: {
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
						const path = join(workspace, file.name);
						await mkdir(dirname(path), { recursive: true });
						await writeFile(path, file.contents);
					}
					const entry = input.files.find(
						(file) => file.kind === "html" && !file.name.includes("/"),
					);
					if (!entry || typeof entry.contents !== "string")
						throw new Error("代码修订缺少根目录 HTML 页面");
					state.html = annotateHtmlAnchors(entry.contents);
					state.previewEntry = entry.name;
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
						entry: state.previewEntry ?? "index.html",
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
				if (!state.previewEntry)
					throw new Error("代码修订缺少可预览的页面入口");
				state.artifacts = [
					...input.files.map((file) =>
						file.name === state.previewEntry
							? { ...file, contents: state.html }
							: file,
					),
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

/** A source revision is another workflow, selected by the runner rather than by a page branch. */
export const codeRevisionPlugin = defineWorkflowPlugin<PageState>({
	id: "code-revision",
	create(context) {
		if (!context.revision) throw new Error("代码修订工作流缺少上一版文件");
		if (!context.parentTokens)
			throw new Error("代码修订工作流缺少上一版 tokens.json");
		return codeRevisionWorkflow({
			...context.revision,
			...(context.config.browserExecutable
				? { browserExecutable: context.config.browserExecutable }
				: {}),
			parentTokens: context.parentTokens,
		});
	},
});
