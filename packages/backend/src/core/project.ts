import { mkdir, readdir, writeFile } from "node:fs/promises";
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

export interface ProjectSummary {
	readonly slug: string;
	readonly dir: string;
	readonly files: number;
}

export async function listProjects(
	root: string,
): Promise<readonly ProjectSummary[]> {
	const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
	const projects: ProjectSummary[] = [];

	for (const entry of entries) {
		if (!entry.isDirectory()) continue;
		const dir = join(root, entry.name);
		const files = await readdir(dir, { recursive: true }).catch(() => []);
		projects.push({ slug: entry.name, dir, files: files.length });
	}

	return projects.sort((a, b) => a.slug.localeCompare(b.slug));
}
