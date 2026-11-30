import { rm } from "node:fs/promises";
import { join } from "node:path";
import { loadConfig } from "../../config.ts";
import { openDatabase } from "../../core/run/database.ts";
import { listProjects, slugify } from "../../core/run/project.ts";
import { SqliteRunStore } from "../../core/run/sqlite-run-store.ts";
import { workspaceConfig } from "../../workspace-root.ts";

/**
 * Cleanup tooling for development:
 *
 *   pnpm clean                  wipe every project directory and artifact
 *   pnpm clean --project name   delete one project (directory plus its history)
 *   pnpm clean --runs 5         keep only the five most recent runs
 *   pnpm db:reset               drop and recreate the database
 */
const config = await loadConfig(workspaceConfig());
const args = process.argv.slice(2);
const flag = (name: string): string | undefined => {
	const index = args.indexOf(name);
	return index === -1 ? undefined : args[index + 1];
};

// A positional argument wins: `pnpm clean my-project` (pnpm would swallow --project).
const positional = args.find((arg) => !arg.startsWith("--"));
const project = flag("--project") ?? positional;
const keep = flag("--runs");

if (project !== undefined) {
	const slug = slugify(project);
	await rm(join(config.workspaceRoot, slug), { recursive: true, force: true });

	const store = new SqliteRunStore(openDatabase(config.databasePath));
	const removed = store.deleteByProject(slug);
	store.close();

	console.log(`✓ 已删除项目「${slug}」：目录 + ${removed} 条历史`);
} else if (keep !== undefined) {
	const store = new SqliteRunStore(openDatabase(config.databasePath));
	const removed = store.prune(Number(keep));
	store.close();
	console.log(`✓ 保留最近 ${keep} 条，删除 ${removed} 条`);
} else if (args.includes("--list")) {
	for (const item of await listProjects(config.workspaceRoot)) {
		console.log(
			`${item.slug.padEnd(28)} ${String(item.files).padStart(4)} files`,
		);
	}
} else {
	await rm(config.workspaceRoot, { recursive: true, force: true });
	await rm(config.outDir, { recursive: true, force: true });
	console.log(`✓ 已清理 ${config.workspaceRoot} 与 ${config.outDir}`);
}
