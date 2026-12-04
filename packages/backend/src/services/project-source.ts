import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Artifact } from "../core/run/artifacts.ts";

const EXCLUDED_DIRECTORIES = new Set([
	"node_modules",
	"attachments",
	"dist",
	"build",
	"coverage",
	"ledger",
	"design",
	"review",
	"artifacts",
]);
const EXCLUDED_FILES = new Set([
	"brief.md",
	"project.json",
	"delivery.json",
	"server-token",
	"auth.json",
	"credentials.json",
	"secrets.json",
	"models.json",
	"mcp.json",
]);
/** Version real project sources with the delivery, excluding dependency trees, history and credentials. */
export async function collectProjectSource(
	workspace: string,
): Promise<Artifact[]> {
	const output: Artifact[] = [];
	async function visit(directory: string, relative: string) {
		for (const entry of await readdir(directory, { withFileTypes: true })) {
			if (
				entry.name.startsWith(".") ||
				entry.name === "node_modules" ||
				(!relative && EXCLUDED_DIRECTORIES.has(entry.name)) ||
				(!relative && EXCLUDED_FILES.has(entry.name))
			)
				continue;
			const name = relative ? `${relative}/${entry.name}` : entry.name;
			if (entry.isSymbolicLink())
				throw new Error(`项目源码不能包含符号链接：${name}`);
			if (entry.isDirectory()) await visit(join(directory, entry.name), name);
			else if (entry.isFile())
				output.push({
					name: `source/${name}`,
					kind: "asset",
					contents: await readFile(join(directory, entry.name)),
				});
		}
	}
	await visit(workspace, "");
	return output.sort((a, b) => a.name.localeCompare(b.name));
}
