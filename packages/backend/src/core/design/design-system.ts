import { access, readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { isMissingPath } from "../../utils/errors.ts";

/**
 * Design-system package.
 *
 * One package is a `DESIGN.md` (human language for tone, colour discipline, component rules) plus `tokens.json` (machine values).
 * The most valuable idea borrowed from OpenDesign: **a design system is data, not constants in code**,
 * so rebranding swaps a directory and never the implementation.
 */
export interface RequiredComponent {
	readonly id: string;
	readonly label: string;
	readonly markup: string;
	readonly style: string;
	readonly script?: string;
}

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
	 * Files the agent may read on demand. Paths and one-line purposes enter the prompt; entries
	 * marked `injectFor` also carry their full contents for those audiences.
	 */
	readonly catalog?: readonly {
		readonly path: string;
		readonly summary: string;
		/** How this audience should read the file; only the selected expert sees it. */
		readonly usage?: string;
		/** Expert ids allowed to see this file. Omitted means every expert. */
		readonly audience?: readonly string[];
		/** Audiences that receive the full file contents inline in their prompt. */
		readonly injectFor?: readonly string[];
		/** Audiences required to read the file before implementation. */
		readonly requiredFor?: readonly string[];
		/** File contents loaded for `injectFor` audiences. */
		readonly content?: string;
	}[];
	/** Component-library markers the delivered page must contain. */
	readonly requiredComponents?: readonly RequiredComponent[];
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
		readonly injectFor?: readonly string[];
		readonly requiredFor?: readonly string[];
	}[];
	readonly requiredComponents?: readonly RequiredComponent[];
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
			if (isMissingPath(error)) return undefined;
			throw error;
		});

	const references = [];
	for (const path of manifest?.inject ?? []) {
		const content = await readFile(join(dir, path), "utf8").catch(
			(error: unknown) => {
				if (isMissingPath(error)) return undefined;
				throw error;
			},
		);
		if (content !== undefined) references.push({ path, content });
	}
	const catalog = [];
	for (const entry of manifest?.catalog ?? []) {
		const path = join(dir, entry.path);
		await access(path).catch(() => {
			throw new Error(`设计系统「${id}」的 catalog 文件不存在：${entry.path}`);
		});
		if (entry.injectFor === undefined || entry.injectFor.length === 0) {
			catalog.push(entry);
			continue;
		}
		const content = await readFile(path, "utf8");
		catalog.push({ ...entry, content });
	}
	return {
		id,
		name: parsed.name ?? id,
		doc: doc.trim(),
		tokens,
		dir,
		references,
		...(manifest?.catalog === undefined ? {} : { catalog }),
		...(manifest?.requiredComponents === undefined
			? {}
			: { requiredComponents: manifest.requiredComponents }),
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
								...(entry.injectFor?.includes(audience)
									? ["  处理：下文已全文注入，按其中的结构、约束和用法实现。"]
									: entry.requiredFor?.includes(audience)
										? ["  处理：实现前必须先用 read 读取，不得跳过。"]
										: []),
								...(entry.usage === undefined
									? []
									: [`  读取方式：${entry.usage}`]),
							].join("\n"),
						),
					].join("\n\n"),
				]),
		...granted.flatMap((entry) =>
			entry.injectFor?.includes(audience) && entry.content !== undefined
				? [
						[
							`## 已注入资料：${join(system.dir, entry.path)}`,
							entry.content,
						].join("\n\n"),
					]
				: [],
		),
	].join("\n\n");
}

/**
 * Top-level implementation prerequisite for audiences that own component reuse.
 * Injected files live in the design-system context; read-required files stay on disk.
 */
export function designSystemImplementationContext(
	system: DesignSystem,
	audience: string,
): string | undefined {
	const required = (system.catalog ?? []).filter(
		(entry) =>
			entry.injectFor?.includes(audience) ||
			entry.requiredFor?.includes(audience),
	);
	if (required.length === 0) return undefined;
	const lines = required.map((entry) =>
		[
			`- ${join(system.dir, entry.path)} — ${entry.summary}`,
			...(entry.injectFor?.includes(audience)
				? [
						"  处理：全文已注入下方设计系统资料，必须按其中的结构、约束和用法实现。",
					]
				: [
						"  处理：写页面代码前必须先用 read 读取；大文件可按需分段读取，但不得跳过。",
					]),
			...(entry.usage === undefined ? [] : [`  要求：${entry.usage}`]),
		].join("\n"),
	);
	return [
		"# 实现前必须使用设计系统组件库",
		"以下资料是本任务的实现输入，不是可选参考。写页面代码之前必须先读或使用；组件库有匹配组件时必须复用其 markup、样式与行为，不得另写同名交互，也不得用自建样式代替组件库样式。",
		...lines,
		"交付后平台会检查组件库结构标记、样式规则和初始化逻辑；缺失会被判为失败并进入返工。",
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
