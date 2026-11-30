import { fillColors } from "./penpot.ts";
import type { DesignPayload, DesignProvider } from "./types.ts";

/**
 * OpenDesign integration.
 *
 * The repository has no verified OpenDesign API protocol or real response sample.
 * The catalog entry stays so the UI can explain the state; do not treat guessed HTTP routes as wired.
 */
export const openDesignProvider: DesignProvider = {
	id: "opendesign",
	title: "OpenDesign",
	available: false,
	unavailableReason: "OpenDesign 接口协议尚未验证，暂不可用",
	credentials: ["OPENDESIGN_TOKEN"],
	async fetch(): Promise<DesignPayload> {
		throw new Error("OpenDesign 接口协议尚未验证，暂不可用");
	},
};

/**
 * Normalise an OpenDesign project response into a DesignPayload.
 *
 * WARNING: this payload shape is **assumed** — no real OpenDesign sample exists here, so the
 * structure below follows the public project model and must be calibrated against a real sample:
 *
 * ```
 * {
 *   id?: string, name?: string, revision?: number,
 *   styles?: { colors?: Record<string, string>, fonts?: Record<string, string> },
 *   colors?: Record<string, string>,
 *   fonts?: Record<string, string>,
 *   components?: (string | { name?: string })[],
 *   pages?: { objects?: Record<string, Obj> | Obj[] }[]
 * }
 * Obj = { type?: string, name?: string, fills?: Fill[] }
 * Fill = { r, g, b, a? } | { color?: Channels } | { fillColor?: Channels }   // channels 0–1
 * ```
 *
 * Resolution order: standard positions first (styles.colors / colors, components[], pages[].objects),
 * then a fallback scan of shape names and fills. Missing fields never throw; they are empty.
 */
export function parseOpenDesign(json: unknown): DesignPayload {
	const project = isRecord(json) ? json : {};
	const styles = isRecord(project.styles) ? project.styles : {};

	const colors: Record<string, string> = {
		...stringEntries(styles.colors),
		...stringEntries(project.colors),
	};
	const fonts: Record<string, string> = {
		...stringEntries(styles.fonts),
		...stringEntries(project.fonts),
	};

	const objects = graphics(project);
	const components: string[] = [
		...declaredComponents(project),
		...objects.map(objectName),
	];
	for (const object of objects) {
		const name = objectName(object);
		for (const [key, hex] of fillColors(object, name)) {
			if (colors[key] === undefined) colors[key] = hex;
		}
	}

	const meta: Record<string, string> = {};
	if (typeof project.name === "string" && project.name.length > 0)
		meta.name = project.name;
	if (typeof project.id === "string" && project.id.length > 0)
		meta.id = project.id;
	// revision may be a number or a string; accept both rather than losing metadata to a type difference.
	if (
		typeof project.revision === "number" ||
		typeof project.revision === "string"
	) {
		meta.revision = String(project.revision);
	}

	const named = components.filter((name) => name.length > 0);
	return { colors, fonts, components: [...new Set(named)], meta };
}

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** `{ primary: '#0b318f' }`; non-string values (gradients, alias objects) are skipped. */
function stringEntries(value: unknown): Record<string, string> {
	const entries: Record<string, string> = {};
	if (!isRecord(value)) return entries;

	for (const [key, item] of Object.entries(value)) {
		if (typeof item === "string" && item.length > 0) entries[key] = item;
	}
	return entries;
}

/** `components: ['Button', { name: 'Card' }]`: both shapes are accepted. */
function declaredComponents(project: Json): readonly string[] {
	const list = Array.isArray(project.components) ? project.components : [];
	const names: string[] = [];

	for (const entry of list) {
		if (typeof entry === "string") names.push(entry);
		else if (isRecord(entry) && typeof entry.name === "string")
			names.push(entry.name);
	}

	return names;
}

/** Fallback: shapes under pages[].objects, where objects may be a dictionary or an array. */
function graphics(project: Json): readonly Json[] {
	const pages = Array.isArray(project.pages) ? project.pages : [];
	const found: Json[] = [];

	for (const page of pages) {
		if (!isRecord(page)) continue;
		if (Array.isArray(page.objects))
			found.push(...page.objects.filter(isRecord));
		else if (isRecord(page.objects))
			found.push(...Object.values(page.objects).filter(isRecord));
	}

	return found;
}

function objectName(object: Json): string {
	return typeof object.name === "string" ? object.name.trim() : "";
}
