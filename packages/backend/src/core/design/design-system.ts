import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { z } from "zod";
import { isMissingPath } from "../../utils/errors.ts";
import {
	componentContext,
	componentFiles,
	htmlComponents,
} from "./html-components.ts";

const relativePath = z
	.string()
	.min(1)
	.refine(
		(path) =>
			path
				.split("/")
				.every((part) => part !== "" && part !== "." && part !== ".."),
		"设计资料须使用包内相对路径",
	);
const roots = z.array(relativePath).optional();
const catalogEntry = z.strictObject({
	path: relativePath,
	summary: z.string().min(1),
	roots,
	stages: z.array(z.string()).optional(),
	targets: z.array(z.string()).optional(),
});
const referenceManifest = z.strictObject({
	inject: z.array(relativePath).optional(),
	catalog: z.array(catalogEntry).optional(),
	roots,
	htmlComponents: relativePath.optional(),
});
const tokenFile = z
	.object({ id: z.string().optional(), name: z.string().optional() })
	.catchall(z.record(z.string(), z.string()));

export interface DesignSystem {
	readonly id: string;
	readonly name: string;
	readonly doc: string;
	readonly tokens: Readonly<Record<string, Readonly<Record<string, string>>>>;
	readonly dir: string;
	readonly references: readonly { path: string; content: string }[];
	readonly catalog: readonly z.infer<typeof catalogEntry>[];
	readonly roots: readonly string[];
	readonly components?: ReturnType<typeof htmlComponents>;
}

export interface DesignSystemInfo {
	readonly id: string;
	readonly title: string;
}

async function optionalFile(path: string) {
	return readFile(path, "utf8").catch((error: unknown) => {
		if (isMissingPath(error)) return;
		throw error;
	});
}

export async function loadDesignSystem(
	root: string,
	id: string,
): Promise<DesignSystem | undefined> {
	const dir = resolve(root, id);
	const doc = await optionalFile(join(dir, "DESIGN.md"));
	if (doc === undefined) return;
	const {
		name,
		id: tokenId,
		...tokens
	} = tokenFile.parse(
		JSON.parse(await readFile(join(dir, "tokens.json"), "utf8")),
	);
	if (tokenId && tokenId !== id) throw new Error(`设计令牌与品牌不匹配：${id}`);
	const raw = await optionalFile(join(dir, "references.json"));
	const manifest = referenceManifest.parse(
		raw === undefined ? {} : JSON.parse(raw),
	);
	const packageRoot = await realpath(dir);
	async function verify(path: string, directory = false) {
		const file = join(packageRoot, path);
		if (
			!(await realpath(file)).startsWith(packageRoot + sep) ||
			!(directory
				? (await stat(file)).isDirectory()
				: (await stat(file)).isFile())
		)
			throw new Error(`设计系统资料路径无效：${path}`);
	}
	const read = async (path: string) => {
		await verify(path);
		return readFile(join(dir, path), "utf8");
	};
	const references = await Promise.all(
		(manifest.inject ?? []).map(async (path) => ({
			path,
			content: await read(path),
		})),
	);
	const catalog = manifest.catalog ?? [];
	const roots = manifest.roots ?? [];
	const components = manifest.htmlComponents
		? htmlComponents(
				manifest.htmlComponents,
				await read(manifest.htmlComponents),
			)
		: undefined;
	await Promise.all([
		...[...roots, ...catalog.flatMap((entry) => entry.roots ?? [])].map(
			(path) => verify(path, true),
		),
		...catalog.map((entry) => verify(entry.path)),
		...(components
			? componentFiles(components).map((path) => verify(path))
			: []),
	]);
	return {
		id,
		name: name ?? id,
		doc: doc.trim(),
		dir,
		tokens,
		references,
		catalog,
		roots,
		...(components ? { components } : {}),
	};
}

/** A stage sees exactly the package files exposed to its tools. */
export function designSystemContext(
	system: DesignSystem,
	stage: string,
	target: string,
) {
	const catalog = system.catalog.filter(
		(entry) =>
			(!entry.stages || entry.stages.includes(stage)) &&
			(!entry.targets || entry.targets.includes(target)),
	);
	const components =
		target === "static-html" && ["ui", "implement", "review"].includes(stage)
			? system.components
			: undefined;
	const files = [
		"DESIGN.md",
		"tokens.json",
		...system.roots,
		...system.references.map((ref) => ref.path),
		...catalog.flatMap((entry) => [entry.path, ...(entry.roots ?? [])]),
		...(components ? componentFiles(components) : []),
	];
	const prompt = [
		`# 设计系统：${system.name}`,
		`资料根目录：${system.dir}（可用 design-systems/${system.id}）。以下路径相对此目录，仅可检索和读取本阶段授权的资料。品牌默认值见 tokens.json，页面取值以本轮有效令牌为准。`,
		system.doc,
		...system.references.map((ref) => `## ${ref.path}\n${ref.content}`),
		...catalog.map((entry) => `- ${entry.path} — ${entry.summary}`),
		components && componentContext(components),
	]
		.filter(Boolean)
		.join("\n\n");
	return { prompt, readRoots: files.map((file) => join(system.dir, file)) };
}

export async function listDesignSystems(
	root: string,
): Promise<readonly string[]> {
	const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
	return entries
		.filter((entry) => entry.isDirectory())
		.map((entry) => entry.name)
		.sort();
}

/** Picker entries use the package's own display name, never a product-specific id switch. */
export async function listDesignSystemCatalog(
	root: string,
): Promise<readonly DesignSystemInfo[]> {
	const ids = await listDesignSystems(root);
	const systems = await Promise.all(
		ids.map(async (id) => {
			const system = await loadDesignSystem(root, id);
			return system === undefined
				? undefined
				: { id: system.id, title: system.name };
		}),
	);
	return systems.filter(
		(system): system is DesignSystemInfo => system !== undefined,
	);
}

/**
 * Render tokens into a CSS variable block.
 *
 * Both modes are emitted: `:root` for light and `[data-theme=dark]` for dark,
 * with `prefers-color-scheme` covering the case where nothing was chosen explicitly.
 * Page code then only uses `var(--color-*)`, and switching the theme changes no structure.
 */
export function designSystemCss(system: DesignSystem): string {
	const vars = (group: "color" | "colorDark", prefix: string): string[] => {
		const lines: string[] = [];
		for (const [key, value] of Object.entries(system.tokens[group] ?? {})) {
			lines.push(`  --${prefix}-${key}: ${value};`);
		}
		return lines;
	};

	const darkVars = vars("colorDark", "color");
	const hasDark = darkVars.length > 0;

	const lines: string[] = [":root {"];
	lines.push(...vars("color", "color"));
	for (const group of ["radius", "space"] as const) {
		for (const [key, value] of Object.entries(system.tokens[group] ?? {})) {
			lines.push(`  --${group}-${key}: ${value};`);
		}
	}
	const font = system.tokens.font ?? {};
	if (font.sans !== undefined) lines.push(`  --font-sans: ${font.sans};`);
	if (font["body-size"] !== undefined)
		lines.push(`  --font-size-body: ${font["body-size"]};`);
	if (font["display-size"] !== undefined) {
		lines.push(`  --font-size-display: ${font["display-size"]};`);
	}
	if (font["line-height"] !== undefined)
		lines.push(`  --line-height: ${font["line-height"]};`);
	lines.push("}");

	if (hasDark) {
		lines.push("");
		lines.push('[data-theme="dark"] {');
		lines.push(...darkVars);
		lines.push("}");
		lines.push("");
		lines.push("@media (prefers-color-scheme: dark) {");
		lines.push('  :root:not([data-theme="light"]) {');
		lines.push(...darkVars.map((line) => `  ${line}`));
		lines.push("  }");
		lines.push("}");
	}

	return lines.join("\n");
}

/**
 * Brand tokens as defaults under the run's theme.
 *
 * The design system is the brand truth (a card radius, a line colour); the theme and an explicit
 * task choice win where they overlap, so picking another palette still changes the result.
 */
export function mergeDesignTokens(
	base: import("./design-tokens.ts").Tokens,
	system: DesignSystem,
): import("./design-tokens.ts").Tokens {
	return {
		...base,
		color: { ...system.tokens.color, ...base.color },
		font: { ...system.tokens.font, ...base.font },
		radius: { ...system.tokens.radius, ...base.radius },
		space: { ...system.tokens.space, ...base.space },
	};
}
