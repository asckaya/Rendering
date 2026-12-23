import {
	copyFile,
	mkdir,
	readFile,
	realpath,
	stat,
	writeFile,
} from "node:fs/promises";
import { dirname, extname } from "node:path";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { z } from "zod";
import {
	inReferenceRoots,
	mutateFile,
	readPath,
	type WorkspaceGuardOptions,
} from "./workspace-guard.ts";

const args = z.strictObject({
	source: z.string().min(1),
	path: z.string().min(1),
	marker: z.string().min(1).optional(),
});
const media = new Map([
	[".png", "image/png"],
	[".jpg", "image/jpeg"],
	[".jpeg", "image/jpeg"],
	[".webp", "image/webp"],
	[".svg", "image/svg+xml"],
	[".gif", "image/gif"],
	[".woff", "font/woff"],
	[".woff2", "font/woff2"],
	[".ttf", "font/ttf"],
	[".otf", "font/otf"],
]);

/** Transfer bytes without giving the model a shell or sending binary data through its context. */
export function importAssetTool(
	cwd: string,
	options: WorkspaceGuardOptions,
): ToolDefinition {
	return {
		name: "import_asset",
		executionMode: "sequential",
		label: "导入素材",
		description:
			"从授权资料目录导入图片、字体、CSS、JS 或许可文本。source 使用资料绝对路径或 design-systems/<id>/ 下的素材路径，path 是可写目标。省略 marker 时按原扩展名复制文件。提供 marker 时，将目标源码中的唯一标记替换为图片或字体的 data URI，或 CSS、JS、TXT 原文。请自行写好外层标签。",
		parameters: {
			type: "object",
			properties: {
				source: { type: "string", minLength: 1 },
				path: { type: "string", minLength: 1 },
				marker: { type: "string", minLength: 1 },
			},
			required: ["source", "path"],
			additionalProperties: false,
		},
		async execute(_id, raw, signal) {
			signal?.throwIfAborted();
			const input = args.parse(raw);
			const source = await realpath(readPath(cwd, input.source, options));
			if (!inReferenceRoots(source, options) || !(await stat(source)).isFile())
				throw new Error("只能导入授权资料目录内的普通文件");
			const extension = extname(source).toLowerCase();
			const mime = media.get(extension);
			if (!mime && ![".css", ".js", ".txt"].includes(extension))
				throw new Error("不支持的素材类型");
			const { marker } = input;
			await mutateFile(
				"import_asset",
				input.path,
				cwd,
				options,
				signal,
				async (destination) => {
					if (marker === undefined) {
						if (extname(destination).toLowerCase() !== extension)
							throw new Error("复制素材请保留原扩展名");
						await mkdir(dirname(destination), { recursive: true });
						await copyFile(source, destination);
						return;
					}
					if (!/\.(?:html|css|[jt]sx?|vue|ets)$/iu.test(destination))
						throw new Error("只能在页面源码中嵌入素材");
					const text = await readFile(destination, "utf8");
					const at = text.indexOf(marker);
					if (at < 0 || at !== text.lastIndexOf(marker))
						throw new Error("目标文件中必须恰好有一个匹配的标记");
					const data = await readFile(source);
					const value = mime
						? `data:${mime};base64,${data.toString("base64")}`
						: data.toString("utf8");
					signal?.throwIfAborted();
					await writeFile(
						destination,
						text.replace(marker, () => value),
						"utf8",
					);
				},
			);
			return {
				content: [{ type: "text", text: `已导入到 ${input.path}` }],
				details: { path: input.path },
			};
		},
	};
}
