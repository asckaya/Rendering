import { lstatSync, realpathSync } from "node:fs";
import {
	basename,
	dirname,
	isAbsolute,
	relative,
	resolve,
	sep,
} from "node:path";
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { isMissingPath } from "../../utils/errors.ts";
import type { AgentRequest } from "./agent-runtime.ts";
import {
	type BrowserPreview,
	browserPrefix,
	browserTools,
} from "./browser-mcp.ts";

export type WorkspaceGuardOptions = Pick<
	AgentRequest,
	"readRoots" | "writePaths"
> & { readonly browser?: BrowserPreview };

function inside(root: string, target: string): boolean {
	const rel = relative(root, target);
	return (
		rel === "" ||
		(rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
	);
}

/** A missing leaf can be created. A dangling link must never be treated as that leaf. */
function canonical(path: string): string | undefined {
	try {
		return realpathSync.native(path);
	} catch (error) {
		if (!isMissingPath(error) || lstatSync(path, { throwIfNoEntry: false }))
			return undefined;
		const parent = dirname(path);
		if (parent === path) return undefined;
		const directory = canonical(parent);
		return directory && resolve(directory, basename(path));
	}
}

function targetPath(
	toolName: string,
	input: Record<string, unknown>,
): string | undefined {
	if (["read", "write", "edit", "import_asset"].includes(toolName)) {
		const value = input.path ?? input.file_path ?? input.filePath;
		return typeof value === "string" && value.length > 0 ? value : undefined;
	}
	if (["grep", "find", "ls"].includes(toolName)) {
		const value = input.path ?? input.file_path ?? input.filePath;
		return typeof value === "string" && value.length > 0 ? value : ".";
	}
	return undefined;
}

export function workspaceGuardViolation(
	toolName: string,
	input: Record<string, unknown>,
	cwd: string,
	options: WorkspaceGuardOptions = {},
): string | undefined {
	const root = realpathSync.native(cwd);
	if (toolName.startsWith(browserPrefix)) {
		const name = toolName.slice(browserPrefix.length);
		if (!options.browser || !browserTools.includes(name))
			return "未授权的浏览器操作";
		if ("filename" in input || "path" in input || "file" in input)
			return "浏览器只直接返回结果，不能指定输出文件";
		if (name === "browser_navigate")
			return input.url === options.browser.url
				? undefined
				: `只能打开本次预览地址 ${options.browser.url}`;
		if (
			name === "browser_resize" &&
			![input.width, input.height].every(
				(n) =>
					typeof n === "number" && Number.isInteger(n) && n > 0 && n <= 4096,
			)
		)
			return "预览宽高应在 1–4096 像素内";
		return options.browser.ready
			? undefined
			: "请先用 browser_navigate 打开最新预览";
	}
	const target = targetPath(toolName, input);
	if (target === undefined)
		return ["read", "write", "edit", "import_asset"].includes(toolName)
			? "需要文件路径"
			: undefined;
	// pi expands these before IO. Only accept paths with the same meaning at both boundaries.
	if (
		/^(?:@|~(?:\/|$)|file:\/\/)|[\u00a0\u2000-\u200a\u202f\u205f\u3000]/u.test(
			target,
		)
	)
		return "请使用普通相对路径或绝对路径";
	const resolved = canonical(resolve(root, target));
	if (!resolved) return "无法确认文件的实际路径";
	if (["write", "edit", "import_asset"].includes(toolName)) {
		if (!inside(root, resolved))
			return `写入和编辑只允许在当前任务目录内：${root}`;
		const name = relative(root, resolved);
		if (
			options.writePaths !== undefined &&
			!options.writePaths.some((path) =>
				path.endsWith("/") ? name.startsWith(path) : name === path,
			)
		)
			return `当前步骤没有此文件的写权限：${name}`;
		const existing = lstatSync(resolved, { throwIfNoEntry: false });
		if (existing && (!existing.isFile() || existing.nlink > 1))
			return "只可修改独立的普通文件";
		return undefined;
	}
	if (toolName === "read") {
		if (!inside(root, resolved) && !inReferenceRoots(resolved, options))
			return `读取其他资料请使用上下文中明确提供的文件；当前任务目录：${root}`;
		// pi tries alternate spellings for a missing read path. Check the exact file before handing it off.
		if (!lstatSync(resolved, { throwIfNoEntry: false })?.isFile())
			return "读取需要已存在的普通文件";
		return undefined;
	}
	return inside(root, resolved)
		? undefined
		: `搜索和列目录只允许在当前任务目录内：${root}`;
}

export function inReferenceRoots(
	path: string,
	options: WorkspaceGuardOptions,
): boolean {
	return (options.readRoots ?? []).some((dir) => {
		const root = canonical(dir);
		return root !== undefined && inside(root, path);
	});
}

export function workspaceGuard(
	cwd: string,
	options: WorkspaceGuardOptions = {},
): ExtensionFactory {
	return (pi) => {
		pi.on("tool_call", (event) => {
			const reason = workspaceGuardViolation(
				event.toolName,
				event.input,
				cwd,
				options,
			);
			if (reason !== undefined) return { block: true, reason };
			if (
				options.browser &&
				["write", "edit", "import_asset"].includes(event.toolName)
			)
				options.browser.invalidate();
			if (
				options.browser &&
				event.toolName === "mcp__playwright__browser_navigate"
			)
				return options.browser.prepare().then(
					() => undefined,
					(error: unknown) => ({
						block: true as const,
						reason: error instanceof Error ? error.message : String(error),
					}),
				);
		});
	};
}
