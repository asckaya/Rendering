import { isAbsolute, normalize, parse } from "node:path";
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";

/** Prevent accidental host-wide discovery, not a shell security sandbox. */
export function hostWideSearch(command: string): boolean {
	for (const match of command.matchAll(
		/\b(find|fd|rg|grep|du)\s+([^\n;|&]+)/g,
	)) {
		const args = match[2]?.match(/'[^']*'|"[^"]*"|[^\s]+/g) ?? [];
		if (
			match[1] === "grep" &&
			!args.some(
				(arg) => /^-[^-]*[rR]/.test(arg) || arg.startsWith("--recursive"),
			)
		)
			continue;
		if (args.some((arg) => broadDirectory(arg.replace(/^(['"])(.*)\1$/, "$2"))))
			return true;
	}
	return false;
}

function broadDirectory(value: string): boolean {
	if (!isAbsolute(value)) return false;
	const path = normalize(value);
	return path === parse(path).root || parse(path).dir === parse(path).root;
}

export function workspaceSearchGuard(cwd: string): ExtensionFactory {
	return (pi) => {
		pi.on("tool_call", (event) => {
			const blocked =
				event.toolName === "bash"
					? "command" in event.input &&
						typeof event.input.command === "string" &&
						hostWideSearch(event.input.command)
					: ["find", "grep"].includes(event.toolName) &&
						"path" in event.input &&
						typeof event.input.path === "string" &&
						broadDirectory(event.input.path);
			if (blocked)
				return {
					block: true,
					reason: `已阻止从服务器根目录或顶层目录递归搜索。当前任务目录：${cwd}。请直接读取该目录的 brief.md、design/ux.md、design/ui.md，或在任务目录及已提供的素材子目录内查找；文件缺失请明确报告。`,
				};
		});
	};
}
