import { lstat, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, win32 } from "node:path";
import { zip } from "fflate";
import { z } from "zod";

export type ArtifactKind =
	| "html"
	| "json"
	| "markdown"
	| "pptx"
	| "asset"
	| "archive";

export interface Artifact {
	readonly name: string;
	readonly kind: ArtifactKind;
	readonly contents: string | Uint8Array;
}

export interface Delivery {
	readonly dir: string;
	readonly files: readonly string[];
}

export function assertArtifactName(name: string): void {
	if (
		!name ||
		isAbsolute(name) ||
		win32.isAbsolute(name) ||
		name.includes("\\") ||
		name.includes("\0") ||
		name.split("/").some((part) => !part || part === "." || part === "..")
	)
		throw new Error(`非法产物名：${name}`);
}

export function artifactBytes(artifact: Artifact): Uint8Array {
	if (typeof artifact.contents === "string")
		return Buffer.from(artifact.contents);
	if (artifact.contents instanceof Uint8Array) return artifact.contents;
	// Buffer.toJSON runs before the checkpoint serializer sees a Buffer. Validate
	// that persisted representation before passing bytes into the ZIP encoder.
	const saved = z
		.object({
			type: z.literal("Buffer"),
			data: z.array(z.number().int().min(0).max(255)),
		})
		.strict()
		.safeParse(artifact.contents);
	if (saved.success) return Uint8Array.from(saved.data.data);
	throw new Error(`交付文件内容不是有效字节：${artifact.name}`);
}

/** Bundle files keep their relative layout and never follow filesystem links. */
export async function collectBundleArtifacts(
	root: string,
	prefix = "app",
): Promise<Artifact[]> {
	const info = await lstat(root);
	if (!info.isDirectory() || info.isSymbolicLink())
		throw new Error("交付目录必须是实际目录，不能使用符号链接");
	const artifacts: Artifact[] = [];
	async function visit(directory: string, relative: string) {
		const entries = await readdir(directory, { withFileTypes: true });
		for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
			const name = relative ? `${relative}/${entry.name}` : entry.name;
			const path = join(directory, entry.name);
			if (entry.isSymbolicLink())
				throw new Error(`交付资源不能使用符号链接：${name}`);
			if (entry.isDirectory()) await visit(path, name);
			else if (entry.isFile())
				artifacts.push({
					name: `${prefix}/${name}`,
					kind: "asset",
					contents: await readFile(path),
				});
			else throw new Error(`不支持的交付资源类型：${name}`);
		}
	}
	await visit(root, "");
	return artifacts;
}

export async function archiveArtifacts(
	artifacts: readonly Artifact[],
): Promise<Artifact> {
	const files: Record<string, Uint8Array> = Object.create(null);
	for (const artifact of artifacts) {
		assertArtifactName(artifact.name);
		if (files[artifact.name])
			throw new Error(`产物文件名重复：${artifact.name}`);
		files[artifact.name] = artifactBytes(artifact);
	}
	// Compression runs off the event loop; a bundle with images must not stall the run.
	const contents = await new Promise<Uint8Array>((resolve, reject) =>
		zip(files, { level: 6 }, (error, data) =>
			error ? reject(error) : resolve(data),
		),
	);
	return { name: "project.zip", kind: "archive", contents };
}

/** A delivery is a set of written files. The name is the path, and it may not escape. */
export async function writeArtifacts(
	dir: string,
	artifacts: readonly Artifact[],
): Promise<Delivery> {
	await mkdir(dir, { recursive: true });

	const files: string[] = [];
	const names = new Set<string>();
	for (const artifact of artifacts) {
		assertArtifactName(artifact.name);
		if (names.has(artifact.name))
			throw new Error(`产物文件名重复：${artifact.name}`);
		names.add(artifact.name);
	}
	for (const artifact of artifacts) {
		const path = join(dir, artifact.name);
		await mkdir(dirname(path), { recursive: true });
		await writeFile(path, artifactBytes(artifact), { flag: "wx" });
		files.push(path);
	}

	return { dir, files };
}
