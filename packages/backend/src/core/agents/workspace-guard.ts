import { realpathSync } from "node:fs";
import {
	basename,
	dirname,
	isAbsolute,
	relative,
	resolve,
	sep,
} from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";

export interface WorkspaceGuardOptions {
	/** Reference directories outside the workspace that read-only tools may inspect. */
	readonly readRoots?: readonly string[];
}

function inside(root: string, target: string): boolean {
	const rel = relative(root, target);
	return (
		rel === "" ||
		(rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
	);
}

function canonical(path: string): string {
	try {
		return realpathSync.native(path);
	} catch {
		const parent = dirname(path);
		if (parent === path) return path;
		return resolve(canonical(parent), basename(path));
	}
}

function targetPath(
	toolName: string,
	input: Record<string, unknown>,
): string | undefined {
	if (["read", "write", "edit"].includes(toolName)) {
		const value = input.path ?? input.file_path ?? input.filePath;
		return typeof value === "string" && value.length > 0 ? value : undefined;
	}
	if (["grep", "find", "ls"].includes(toolName)) {
		const value = input.path ?? input.file_path ?? input.filePath;
		return typeof value === "string" && value.length > 0 ? value : ".";
	}
	return undefined;
}

function browserUrlAllowed(url: string, cwd: string): boolean {
	if (url === "about:blank") return true;
	if (url.startsWith("file://")) {
		try {
			return inside(cwd, canonical(fileURLToPath(url)));
		} catch {
			return false;
		}
	}
	try {
		const parsed = new URL(url);
		return (
			["http:", "https:"].includes(parsed.protocol) &&
			["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname)
		);
	} catch {
		return false;
	}
}

export function workspaceGuardViolation(
	toolName: string,
	input: Record<string, unknown>,
	cwd: string,
	options: WorkspaceGuardOptions = {},
): string | undefined {
	const root = canonical(cwd);
	if (toolName === "mcp__playwright__browser_navigate") {
		const url = typeof input.url === "string" ? input.url : "";
		return browserUrlAllowed(url, root)
			? undefined
			: "浏览器只打开当前任务目录内的本地页面或本机服务地址";
	}
	const target = targetPath(toolName, input);
	if (target === undefined) return undefined;
	const resolved = canonical(resolve(root, target));
	if (["write", "edit"].includes(toolName))
		return inside(root, resolved)
			? undefined
			: `写入和编辑只允许在当前任务目录内：${root}`;
	if (toolName === "read") {
		const readRoots = (options.readRoots ?? []).map(canonical);
		return inside(root, resolved) ||
			readRoots.some((readRoot) => inside(readRoot, resolved))
			? undefined
			: `读取其他资料请使用上下文中明确提供的文件；当前任务目录：${root}`;
	}
	return inside(root, resolved)
		? undefined
		: `搜索和列目录只允许在当前任务目录内：${root}`;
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
		});
	};
}
