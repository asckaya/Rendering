import { execFile } from "node:child_process";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";

const execute = promisify(execFile);
const findingsSchema = z.array(
	z.object({
		antipattern: z.string(),
		name: z.string(),
		line: z.number().optional(),
		selector: z.string().optional(),
	}),
);

/** Run a preinstalled detector on the built HTML. Impeccable uses exit 2 for findings. */
export async function visualReview(
	workspace: string,
	entry: string,
	signal: AbortSignal,
): Promise<string> {
	const binary = process.env.RENDERING_IMPECCABLE_BINARY;
	const path = resolve(workspace, entry);
	const local = relative(workspace, path);
	if (!binary) return "Impeccable 自动扫描未配置，本轮使用专家视觉复核。";
	if (!isAbsolute(binary))
		return "Impeccable 自动扫描未运行：检测器须配置为绝对路径。";
	if (
		isAbsolute(local) ||
		local === ".." ||
		local.startsWith(`..${sep}`) ||
		!local.endsWith(".html")
	)
		return "Impeccable 自动扫描未运行：本轮没有可扫描的 HTML 文件。";

	try {
		const args = [
			"detect",
			"--json",
			"--no-config",
			"--no-inline-ignores",
			path,
		];
		const { stdout } = await execute(binary, args, {
			cwd: workspace,
			signal,
			timeout: 15_000,
			maxBuffer: 512 * 1024,
		}).catch((error: unknown) => {
			const findingExit = z
				.object({ code: z.literal(2), stdout: z.string() })
				.safeParse(error);
			if (!findingExit.success) throw error;
			return findingExit.data;
		});
		const findings = findingsSchema.parse(JSON.parse(stdout));
		return [
			`Impeccable 静态扫描发现 ${findings.length} 项，供专家核实。`,
			...findings
				.slice(0, 12)
				.map(
					({ antipattern, name, line, selector }) =>
						`- ${antipattern.slice(0, 80)} · ${name.slice(0, 100)}${line ? ` · 第 ${line} 行` : ""}${selector ? ` · ${selector.slice(0, 120)}` : ""}`,
				),
			...(findings.length > 12 ? ["仅展示前 12 项。"] : []),
		].join("\n");
	} catch {
		signal.throwIfAborted();
		return "Impeccable 自动扫描失败，本轮使用专家视觉复核。请检查检测器配置和安装。";
	}
}
