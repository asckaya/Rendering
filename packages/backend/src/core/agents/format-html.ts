import { readFile, writeFile } from "node:fs/promises";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { z } from "zod";
import { mutateFile, type WorkspaceGuardOptions } from "./workspace-guard.ts";

const args = z.strictObject({ path: z.string().min(1) });

export function formatHtmlTool(
	cwd: string,
	options: WorkspaceGuardOptions,
): ToolDefinition {
	return {
		name: "format_html",
		executionMode: "sequential",
		label: "格式化 HTML",
		description:
			"对已完成的可写 HTML 文件就地格式化，包括内联 CSS 和 JS。只需传 path，不要重发文件内容。返回修改状态和行数，不执行页面代码。",
		parameters: {
			type: "object",
			properties: { path: { type: "string", minLength: 1 } },
			required: ["path"],
			additionalProperties: false,
		},
		async execute(_id, raw, signal) {
			const input = args.parse(raw);
			return mutateFile(
				"format_html",
				input.path,
				cwd,
				options,
				signal,
				async (file) => {
					// Standalone uses only the bundled parsers and never evaluates workspace configuration.
					const [{ format }, html, postcss, babel, estree, source] =
						await Promise.all([
							import("prettier/standalone"),
							import("prettier/plugins/html"),
							import("prettier/plugins/postcss"),
							import("prettier/plugins/babel"),
							import("prettier/plugins/estree"),
							readFile(file, { encoding: "utf8", signal }),
						]);
					const formatted = await format(source, {
						parser: "html",
						plugins: [html, postcss, babel, estree],
						tabWidth: 2,
						printWidth: 100,
						htmlWhitespaceSensitivity: "css",
						endOfLine: "auto",
					});
					signal?.throwIfAborted();
					const changed = formatted !== source;
					if (changed) await writeFile(file, formatted, "utf8");
					const lines = formatted.trimEnd().split(/\r\n?|\n/u).length;
					return {
						content: [
							{
								type: "text",
								text: `${input.path} ${changed ? "已格式化" : "格式无需调整"}，共 ${lines} 行。`,
							},
						],
						details: { path: input.path, changed, lines },
					};
				},
			);
		},
	};
}
