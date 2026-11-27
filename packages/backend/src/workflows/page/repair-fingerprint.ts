import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

/** Hash page/source/assets, excluding collaboration records changed by every attempt. */
export async function repairFingerprint(
	workspace: string,
	builtTarget: boolean,
): Promise<string> {
	const digest = createHash("sha256");
	const ignoredDirectories = new Set([
		"node_modules",
		"ledger",
		"review",
		"artifacts",
		"coverage",
	]);
	const handoffs = new Set([
		"brief.md",
		"design/ux.md",
		"design/ui.md",
		"design/business.md",
		"design/brand.md",
	]);
	async function visit(relative: string) {
		const entries = await readdir(join(workspace, relative), {
			withFileTypes: true,
		});
		for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
			const name = relative ? `${relative}/${entry.name}` : entry.name;
			if (entry.name.startsWith(".") || handoffs.has(name)) continue;
			if (entry.isDirectory()) {
				if (
					ignoredDirectories.has(entry.name) ||
					(builtTarget && !relative && ["dist", "build"].includes(entry.name))
				)
					continue;
				await visit(name);
			} else if (entry.isSymbolicLink())
				throw new Error(`返工源码包含符号链接：${name}`);
			else if (entry.isFile())
				digest
					.update(name)
					.update("\0")
					.update(await readFile(join(workspace, name)))
					.update("\0");
		}
	}
	await visit("");
	return digest.digest("hex");
}
