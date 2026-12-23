import { access, constants, readFile, writeFile } from "node:fs/promises";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export async function registerEdit(pi: ExtensionAPI, cwd: string) {
	const { createEditToolDefinition } = await import(
		"@earendil-works/pi-coding-agent"
	);
	const edit = createEditToolDefinition(cwd);
	pi.registerTool({
		...edit,
		description:
			"在同一文件原文上执行一组短小、唯一、不重叠的精确替换。任何一项不匹配则整组不写入，修正后直接重试整组。",
		async execute(id, input, signal, update, ctx) {
			// Check the SDK's queued read before its fuzzy matching can rewrite punctuation.
			const exact = createEditToolDefinition(cwd, {
				operations: {
					access: (path) => access(path, constants.R_OK | constants.W_OK),
					writeFile: (path, content) => writeFile(path, content, "utf8"),
					async readFile(path) {
						const data = await readFile(path);
						const original = data
							.toString("utf8")
							.replace(/^\uFEFF/u, "")
							.replace(/\r\n?/gu, "\n");
						for (const [index, edit] of input.edits.entries()) {
							const text = edit.oldText.replace(/\r\n?/gu, "\n");
							const at = original.indexOf(text);
							if (!text || at < 0 || at !== original.lastIndexOf(text))
								throw new Error(
									`edits[${index}].oldText ${at < 0 ? "未匹配" : "未唯一匹配"}。整次编辑未写入，修正后直接重试整组，无需反复 grep/read 确认。`,
								);
						}
						return data;
					},
				},
			});
			return exact.execute(id, input, signal, update, ctx);
		},
	});
}
