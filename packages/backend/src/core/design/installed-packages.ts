import { readFile, realpath } from "node:fs/promises";
import { join, relative } from "node:path";
import { z } from "zod";
import { isMissingPath } from "../../utils/errors.ts";

const packageName = z.string().regex(/^(?:@[\w.-]+\/)?[\w-][\w.-]*$/u);
const dependencies = z.record(packageName, z.string());
const project = z.object({
	dependencies: dependencies.optional(),
	devDependencies: dependencies.optional(),
});
const installed = z.object({ version: z.string().regex(/^[\w.+-]+$/u) });

/** Index installed versions without resolving or executing a package entrypoint. */
export async function installedPackageContext(cwd: string) {
	const root = await realpath(cwd);
	async function local(path: string) {
		const file = await realpath(join(root, path)).catch((error: unknown) => {
			if (isMissingPath(error)) return;
			throw error;
		});
		if (file && relative(root, file).startsWith(".."))
			throw new Error(`依赖路径超出项目：${path}`);
		return file;
	}
	const manifest = await local("package.json");
	if (!manifest) return;
	const { dependencies, devDependencies } = project.parse(
		JSON.parse(await readFile(manifest, "utf8")),
	);
	const names = Object.keys({ ...dependencies, ...devDependencies }).sort();
	if (!names.length) return;
	const versions = await Promise.all(
		names.map(async (name) => {
			const file = await local(`node_modules/${name}/package.json`);
			if (!file) return `${name}（未安装）`;
			const pkg = installed.parse(JSON.parse(await readFile(file, "utf8")));
			return `${name}@${pkg.version}`;
		}),
	);
	return [
		`工程依赖：${versions.join("、")}。`,
		"按需在 node_modules/<包名>/ 用 ls 看目录、grep 找符号、read 读取 package.json 的 exports、types 或实现片段。依赖只读，包内可能只提供编译文件。",
		(await local("node_modules/.pnpm/node_modules"))
			? "间接依赖可在 node_modules/.pnpm/node_modules/<包名>/ 查阅。"
			: undefined,
	]
		.filter(Boolean)
		.join("\n");
}
