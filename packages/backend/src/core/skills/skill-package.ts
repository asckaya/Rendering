import { createHash, randomUUID } from "node:crypto";
import {
	lstat,
	mkdir,
	readdir,
	readFile,
	rename,
	rm,
	writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { statePaths } from "../run/state-paths.ts";
import { parseSkill, type Skill } from "./skill-registry.ts";

/** Read bytes without following links; skill updates never run downloaded scripts. */
export async function packageFiles(dir: string): Promise<Map<string, Buffer>> {
	const files = new Map<string, Buffer>();
	async function visit(path: string, prefix: string) {
		const stat = await lstat(path);
		if (stat.isSymbolicLink()) throw new Error("技能包包含符号链接，拒绝保存");
		if (!stat.isDirectory()) throw new Error("技能包目录无效");
		for (const entry of (await readdir(path)).sort()) {
			const full = join(path, entry);
			const name = prefix + entry;
			const info = await lstat(full);
			if (info.isSymbolicLink()) throw new Error(`技能包包含符号链接：${name}`);
			if (info.isDirectory()) await visit(full, `${name}/`);
			else if (info.isFile()) files.set(name, await readFile(full));
			else throw new Error(`不支持的技能文件：${name}`);
		}
	}
	await visit(dir, "");
	if (!files.has("SKILL.md")) throw new Error("缺少 SKILL.md");
	return files;
}
export function packageHash(files: ReadonlyMap<string, Buffer>): string {
	const hash = createHash("sha256");
	for (const [name, bytes] of [...files].sort(([a], [b]) =>
		a.localeCompare(b),
	)) {
		hash.update(JSON.stringify([name, bytes.length]));
		hash.update(bytes);
	}
	return hash.digest("hex");
}
export async function savePackage(
	dir: string,
	files: ReadonlyMap<string, Buffer>,
) {
	for (const [name, bytes] of files) {
		if (
			name.split("/").some((p) => p === ".." || p === ".") ||
			name.startsWith("/") ||
			name.includes("\\")
		)
			throw new Error("非法技能文件路径");
		const path = join(dir, name);
		await mkdir(dirname(path), { recursive: true });
		await writeFile(path, bytes);
	}
}
/** Immutable runtime copies protect task snapshots while the editable product file is saved. */
export async function snapshotEnterpriseSkills(
	root: string,
	skills: readonly Skill[],
	publisher: string,
): Promise<readonly Skill[]> {
	return Promise.all(
		skills.map(async (skill) => {
			if (!publisher || skill.meta.metadata?.publisher !== publisher)
				return skill;
			const files = await packageFiles(skill.dir);
			const hash = packageHash(files);
			const cache = statePaths(root).skillCache;
			const dir = join(cache, hash);
			await mkdir(cache, { recursive: true });
			try {
				if (packageHash(await packageFiles(dir)) !== hash)
					throw new Error("技能缓存完整性校验失败");
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
				const temp = join(cache, `.tmp-${randomUUID()}`);
				try {
					await savePackage(temp, files);
					try {
						await rename(temp, dir);
					} catch (failure) {
						if (
							!["EEXIST", "ENOTEMPTY"].includes(
								(failure as NodeJS.ErrnoException).code ?? "",
							)
						)
							throw failure;
						if (packageHash(await packageFiles(dir)) !== hash)
							throw new Error("技能缓存内容冲突");
					}
				} finally {
					await rm(temp, { recursive: true, force: true });
				}
			}
			return parseSkill(files.get("SKILL.md")?.toString() ?? "", dir);
		}),
	);
}
