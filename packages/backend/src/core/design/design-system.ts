import { access, readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";

/**
 * Design-system package.
 *
 * One package is a `DESIGN.md` (human language for tone, colour discipline, component rules) plus `tokens.json` (machine values).
 * The most valuable idea borrowed from OpenDesign: **a design system is data, not constants in code**,
 * so rebranding swaps a directory and never the implementation.
 */
export interface DesignSystem {
	readonly id: string;
	readonly name: string;
	/** DESIGN.md body, injected into the prompt in full. */
	readonly doc: string;
	readonly tokens: Readonly<Record<string, Readonly<Record<string, string>>>>;
	readonly dir: string;
	/** Short brand facts that every expert must see. */
	readonly references?: readonly {
		readonly path: string;
		readonly content: string;
	}[];
	/**
	 * Files the agent may read on demand. Only the path and one-line purpose enter the prompt;
	 * their contents stay on disk so a large component or page reference cannot crowd out the task.
	 */
	readonly catalog?: readonly {
		readonly path: string;
		readonly summary: string;
		/** How this audience should read the file; only the selected expert sees it. */
		readonly usage?: string;
		/** Expert ids allowed to see this file. Omitted means every expert. */
		readonly audience?: readonly string[];
	}[];
}

/** An entry in the design-system picker. */
export interface DesignSystemInfo {
	readonly id: string;
	readonly title: string;
}

interface ReferenceManifest {
	readonly inject?: readonly string[];
	readonly catalog?: readonly {
		readonly path: string;
		readonly summary: string;
		readonly usage?: string;
		readonly audience?: readonly string[];
	}[];
}

export async function loadDesignSystem(
	root: string,
	id: string,
): Promise<DesignSystem | undefined> {
	const dir = resolve(root, id);

	const doc = await readFile(join(dir, "DESIGN.md"), "utf8").catch(
		() => undefined,
	);
	if (doc === undefined) return undefined;

	const raw = await readFile(join(dir, "tokens.json"), "utf8").catch(
		() => "{}",
	);
	const parsed = JSON.parse(raw) as {
		name?: string;
		color?: Record<string, string>;
		[key: string]: unknown;
	};

	const tokens: Record<string, Record<string, string>> = {};
	for (const [group, value] of Object.entries(parsed)) {
		if (typeof value !== "object" || value === null || Array.isArray(value))
			continue;
		tokens[group] = Object.fromEntries(
			Object.entries(value as Record<string, unknown>)
				.filter(([, v]) => typeof v === "string")
				.map(([k, v]) => [k, String(v)]),
		);
	}

	const manifest = await readFile(join(dir, "references.json"), "utf8")
		.then((raw) => JSON.parse(raw) as ReferenceManifest)
		.catch((error: unknown) => {
			if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
			throw error;
		});

	const references = [];
	for (const path of manifest?.inject ?? []) {
		const content = await readFile(join(dir, path), "utf8").catch(
			(error: unknown) => {
				if ((error as NodeJS.ErrnoException).code === "ENOENT")
					return undefined;
				throw error;
			},
		);
		if (content !== undefined) references.push({ path, content });
	}
	for (const entry of manifest?.catalog ?? []) {
		await access(join(dir, entry.path)).catch(() => {
			throw new Error(`设计系统「${id}」的 catalog 文件不存在：${entry.path}`);
		});
	}
	return {
		id,
		name: parsed.name ?? id,
		doc: doc.trim(),
		tokens,
		dir,
		references,
		...(manifest?.catalog === undefined ? {} : { catalog: manifest.catalog }),
	};
}

/**
 * Brand evidence for one expert, plus the catalog files the design system opens to that role.
 *
 * Resource ownership lives in the package, not in expert configuration: adding another brand
 * cannot inherit a component index by accident, and a missing catalog entry is simply not offered.
 */
export function designSystemContext(
	system: DesignSystem,
	audience: string,
): string {
	const granted = (system.catalog ?? []).filter(
		(entry) =>
			entry.audience === undefined || entry.audience.includes(audience),
	);
	return [
		`# 设计系统：${system.name}`,
		`资料根目录（绝对路径）：${system.dir}`,
		"品牌资料、素材清单中的相对路径都以此目录为基准，不以任务工作目录为基准。",
		"以下内容是品牌参考资料；confirmed 条款与待确认项须区分，不得将产品建议称为官方规范。",
		system.doc,
		"## 设计令牌（tokens.json）",
		JSON.stringify(system.tokens, null, 2),
		...(system.references ?? []).map((reference) =>
			[
				`## 参考文件：${join(system.dir, reference.path)}`,
				reference.content,
			].join("\n\n"),
		),
		...(granted.length === 0
			? []
			: [
					[
						"## 可用资料",
						...granted.map((entry) =>
							[
								`- ${join(system.dir, entry.path)} — ${entry.summary}`,
								...(entry.usage === undefined
									? []
									: [`  读取方式：${entry.usage}`]),
							].join("\n"),
						),
					].join("\n\n"),
				]),
	].join("\n\n");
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
