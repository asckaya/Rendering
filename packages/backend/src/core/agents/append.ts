import { appendFile, mkdir, stat } from "node:fs/promises";
import { dirname } from "node:path";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { z } from "zod";
import { mutateFile, type WorkspaceGuardOptions } from "./workspace-guard.ts";

const args = z.strictObject({
	path: z.string().min(1),
	content: z.string().min(1),
});

export function appendTool(
	cwd: string,
	options: WorkspaceGuardOptions,
): ToolDefinition {
	return {
		name: "append",
		executionMode: "sequential",
		label: "追加内容",
		description:
			"按顺序向文件末尾追加一段 UTF-8 原文，不自动换行。文件不存在时创建。返回追加和累计字节数，不要重发已成功的片段。",
		parameters: {
			type: "object",
			properties: {
				path: { type: "string", minLength: 1 },
				content: { type: "string", minLength: 1 },
			},
			required: ["path", "content"],
			additionalProperties: false,
		},
		async execute(_id, raw, signal) {
			const input = args.parse(raw);
			return mutateFile(
				"append",
				input.path,
				cwd,
				options,
				signal,
				async (file) => {
					await mkdir(dirname(file), { recursive: true });
					signal?.throwIfAborted();
					await appendFile(file, input.content, "utf8");
					const bytes = Buffer.byteLength(input.content);
					const { size } = await stat(file);
					return {
						content: [
							{
								type: "text",
								text: `${input.path} 已追加 ${bytes} 字节，共 ${size} 字节。`,
							},
						],
						details: { path: input.path, bytes, size },
					};
				},
			);
		},
	};
}
