import { readdir, readFile } from "node:fs/promises";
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
	/** Optional brand rules and asset catalogue, loaded with this run's design system. */
	readonly references?: readonly {
		readonly path: string;
		readonly content: string;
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

	const references = [];
	for (const path of [
		"assets/manifest.json",
		"knowledge/rules.json",
		"components/catalog.json",
	]) {
		const content = await readFile(join(dir, path), "utf8").catch(
			(error: unknown) => {
				if ((error as NodeJS.ErrnoException).code === "ENOENT")
					return undefined;
				throw error;
			},
		);
		if (content !== undefined) references.push({ path, content });
	}
	return {
		id,
		name: parsed.name ?? id,
		doc: doc.trim(),
		tokens,
		dir,
		references,
	};
}

/** The same brand evidence and file base for every expert, including repair calls. */
export function designSystemContext(system: DesignSystem): string {
	return [
		`# 设计系统：${system.name}`,
		`资料根目录（绝对路径）：${system.dir}`,
		"品牌资料、素材清单中的相对路径都以此目录为基准，不以任务工作目录为基准。",
		"以下内容是品牌参考资料；confirmed 条款与待确认项须区分，不得将产品建议称为官方规范。",
		system.doc,
		...(system.references ?? []).map((reference) =>
			[
				`## 参考文件：${join(system.dir, reference.path)}`,
				reference.content,
			].join("\n\n"),
		),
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
