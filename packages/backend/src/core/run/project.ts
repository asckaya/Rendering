import { existsSync } from "node:fs";
import { mkdir, readdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * A project is a long-lived working directory.
 *
 * Repeated runs in one project reuse the directory and deliver into artifacts/,
 * and deleting a project removes only that directory.
 */
export interface Project {
	readonly slug: string;
	readonly dir: string;
	readonly artifactsDir: string;
}

/** Non-ASCII names still become readable directory names: letters, digits and common CJK survive, the rest folds into hyphens. */
export function slugify(input: string): string {
	const cleaned = input
		.trim()
		.toLowerCase()
		.replace(/[^\p{Letter}\p{Number}]+/gu, "-")
		.replace(/^-+|-+$/gu, "")
		.slice(0, 48);
	return cleaned.length > 0 ? cleaned : "default";
}

export async function openProject(
	root: string,
	name: string,
): Promise<Project> {
	const slug = slugify(name);
	const dir = join(root, slug);
	const artifactsDir = join(dir, "artifacts");

	await mkdir(artifactsDir, { recursive: true });
	await writeFile(
		join(dir, "project.json"),
		`${JSON.stringify({ slug, name, updatedAt: new Date().toISOString() }, null, 2)}\n`,
		"utf8",
	);

	return { slug, dir, artifactsDir };
}

/**
 * Move project directories created before per-user workspaces under `users/default/`.
 *
 * Called once at composition. Another worker may start at the same moment, so a directory
 * that disappeared mid-move (ENOENT) is already migrated, not a failure.
 */
export async function migrateProjects(root: string): Promise<number> {
	const entries = await readdir(root, { withFileTypes: true }).catch(
		(error: unknown) => {
			if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
			throw error;
		},
	);
	const target = join(root, "users", "default");
	let moved = 0;
	for (const entry of entries) {
		if (!entry.isDirectory() || entry.name === "users") continue;
		const to = join(target, entry.name);
		if (existsSync(to)) continue;
		await mkdir(target, { recursive: true });
		try {
			await rename(join(root, entry.name), to);
			moved += 1;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
		}
	}
	return moved;
}
