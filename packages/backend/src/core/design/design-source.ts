import { readFile } from "node:fs/promises";

/**
 * Design-source import.
 *
 * When the client already has a design system, we should not guess its rules — read their export directly:
 * - Figma Variables (arrays from the REST export)
 * - W3C DTCG design tokens (`$value`)
 * - a flat key/value table (simplest, and easiest to hand-write)
 */
export interface DesignSource {
	readonly kind: "tokens-json";
	readonly path: string;
}

export interface ImportedTokens {
	readonly color: Readonly<Record<string, string>>;
	readonly font: Readonly<Record<string, string>>;
	readonly radius: Readonly<Record<string, string>>;
	readonly space: Readonly<Record<string, string>>;
}

type Json = unknown;

export async function importDesignTokens(
	source: DesignSource,
): Promise<ImportedTokens> {
	const raw = JSON.parse(await readFile(source.path, "utf8")) as Json;
	const flat = flatten(raw);

	const color: Record<string, string> = {};
	const font: Record<string, string> = {};
	const radius: Record<string, string> = {};
	const space: Record<string, string> = {};

	for (const [key, value] of Object.entries(flat)) {
		const name = normalizeName(key);
		if (name.length === 0) continue;

		const category = categorize(name);
		if (category === "color") color[name] = value;
		else if (category === "font") font[name] = value;
		else if (category === "radius") radius[name] = value;
		else if (category === "space") space[name] = value;
	}

	return { color, font, radius, space };
}

/** Flatten any export shape into `path → string value`. */
function flatten(
	node: Json,
	prefix = "",
	into: Record<string, string> = {},
): Record<string, string> {
	if (Array.isArray(node)) {
		for (const item of node) {
			const entry = item as { name?: unknown; value?: unknown; type?: unknown };
			if (typeof entry.name !== "string") continue;
			const value = toCss(entry.value, entry.type);
			if (value !== undefined) into[entry.name] = value;
		}
		return into;
	}

	if (node === null || typeof node !== "object") return into;

	const record = node as Record<string, Json>;
	// DTCG: leaves are { $value: ... }
	if ("$value" in record) {
		const value = toCss(record.$value, record.$type);
		if (value !== undefined) into[prefix] = value;
		return into;
	}

	for (const [key, child] of Object.entries(record)) {
		if (key.startsWith("$")) continue;
		const next = prefix.length === 0 ? key : `${prefix}/${key}`;

		if (typeof child === "string" || typeof child === "number") {
			into[next] = String(child);
			continue;
		}

		flatten(child, next, into);
	}

	return into;
}

/** Figma colours are 0–1 r/g/b and DTCG may nest objects; both become CSS values. */
function toCss(value: Json, type: Json): string | undefined {
	if (typeof value === "string") return value;
	if (typeof value === "number") return String(value);

	if (value === null || typeof value !== "object") return undefined;
	const channel = value as { r?: number; g?: number; b?: number; a?: number };

	if (
		typeof channel.r === "number" &&
		typeof channel.g === "number" &&
		typeof channel.b === "number"
	) {
		const to255 = (part: number) => Math.round(part * 255);
		const alpha = channel.a ?? 1;
		return alpha >= 1
			? `#${[channel.r, channel.g, channel.b].map((part) => to255(part).toString(16).padStart(2, "0")).join("")}`
			: `rgb(${to255(channel.r)} ${to255(channel.g)} ${to255(channel.b)} / ${alpha})`;
	}

	if (type === "fontFamily" && "family" in (value as Record<string, unknown>)) {
		return String((value as Record<string, unknown>).family);
	}

	return undefined;
}

/** `color/brand/primary` → `brand-primary`, matching built-in token naming. */
function normalizeName(path: string): string {
	return path
		.split(/[/.]/u)
		.map((part) => part.trim().toLowerCase())
		.filter(
			(part) =>
				part.length > 0 &&
				!["color", "colour", "colors", "font", "fonts"].includes(part),
		)
		.join("-")
		.replace(/[^a-z0-9-]/gu, "")
		.slice(0, 40);
}

function categorize(
	name: string,
): "color" | "font" | "radius" | "space" | undefined {
	if (/(radius|corner|圆角)/u.test(name)) return "radius";
	if (/(space|spacing|gap|padding|margin)/u.test(name)) return "space";
	if (/(font|type|text|leading|line-?height|字)/u.test(name)) return "font";
	if (/(color|brand|primary|accent|bg|ink|surface|line|色)/u.test(name))
		return "color";
	return undefined;
}
