import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * A project is a long-lived working directory.
 *
 * Repeated runs in one project reuse the directory and deliver into artifacts/,
 * and deleting a project removes only that directory.
 */
export interface Project {
	readonly slug: string;
	readonly name: string;
	readonly pinned: boolean;
	readonly dir: string;
	readonly artifactsDir: string;
}

/** The on-disk project record. `pinned` and the display name are user choices, not run data. */
export interface ProjectManifest {
	readonly slug: string;
	readonly name: string;
	readonly pinned: boolean;
	readonly updatedAt: string;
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
	const existing = await readProjectManifest(dir);
	const displayName = existing?.name ?? name;
	const pinned = existing?.pinned ?? false;

	await mkdir(artifactsDir, { recursive: true });
	await writeProjectManifest(dir, { slug, name: displayName, pinned });

	return { slug, name: displayName, pinned, dir, artifactsDir };
}

/** A missing manifest is an old project directory; any other read error is real. */
export async function readProjectManifest(
	dir: string,
): Promise<ProjectManifest | undefined> {
	let text: string;
	try {
		text = await readFile(join(dir, "project.json"), "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw error;
	}
	const parsed: unknown = JSON.parse(text);
	if (
		typeof parsed !== "object" ||
		parsed === null ||
		typeof (parsed as { name?: unknown }).name !== "string"
	)
		throw new Error(`项目清单损坏：${join(dir, "project.json")}`);
	const record = parsed as {
		slug?: unknown;
		name: string;
		pinned?: unknown;
		updatedAt?: unknown;
	};
	return {
		slug: typeof record.slug === "string" ? record.slug : slugify(record.name),
		name: record.name,
		pinned: record.pinned === true,
		updatedAt: typeof record.updatedAt === "string" ? record.updatedAt : "",
	};
}

export async function writeProjectManifest(
	dir: string,
	manifest: { slug: string; name: string; pinned: boolean },
): Promise<void> {
	const record: ProjectManifest = {
		slug: manifest.slug,
		name: manifest.name,
		pinned: manifest.pinned,
		updatedAt: new Date().toISOString(),
	};
	await writeFile(
		join(dir, "project.json"),
		`${JSON.stringify(record, null, 2)}\n`,
		"utf8",
	);
}

/** Project directories are the registry: a project exists while its directory does. */
export async function listProjectDirs(
	root: string,
): Promise<readonly ProjectManifest[]> {
	const entries = await readdir(root, { withFileTypes: true }).catch(
		(error: unknown) => {
			if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
			throw error;
		},
	);
	const projects: ProjectManifest[] = [];
	for (const entry of entries) {
		if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
		const dir = join(root, entry.name);
		const manifest = await readProjectManifest(dir);
		projects.push(
			manifest ?? {
				slug: entry.name,
				name: entry.name,
				pinned: false,
				updatedAt: "",
			},
		);
	}
	return projects;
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
