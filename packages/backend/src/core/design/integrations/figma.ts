import { ExternalServiceError } from "../../run/errors.ts";
import type {
	DesignFetchInput,
	DesignPayload,
	DesignProvider,
} from "./types.ts";

const FIGMA_API = "https://api.figma.com";
const TIMEOUT_MS = 20_000;

/** Only frames and text count as components: those names become real elements, rectangles and groups do not. */
const COMPONENT_NODE_TYPES: ReadonlySet<string> = new Set(["FRAME", "TEXT"]);

/**
 * Figma design source.
 *
 * Reads `/v1/files/{key}?geometry=paths` from the REST API: frame and text names become the component list,
 * fills and text styles become tokens. Figma colours are 0–1 r/g/b, normalised to #rrggbb here.
 */
export const figmaProvider: DesignProvider = {
	id: "figma",
	title: "Figma",
	available: true,
	credentials: ["FIGMA_TOKEN"],
	async fetch(input: DesignFetchInput): Promise<DesignPayload> {
		const token = input.token ?? "";
		if (token.length === 0) {
			throw new Error("FIGMA_TOKEN 无效或缺失：没有拿到 Figma 个人访问令牌");
		}

		const base = input.baseUrl ?? FIGMA_API;
		const url = `${base}/v1/files/${encodeURIComponent(input.ref)}?geometry=paths`;
		const response = await fetch(url, {
			headers: { "X-Figma-Token": token },
			signal: AbortSignal.any([
				...(input.signal ? [input.signal] : []),
				AbortSignal.timeout(TIMEOUT_MS),
			]),
		});

		// Figma answers 401 or 403 for an invalid or under-scoped token; separating that from network faults saves a pointless search.
		if (response.status === 401 || response.status === 403) {
			throw new ExternalServiceError("Figma", "令牌无效或无权访问该文件", {
				status: response.status,
			});
		}
		if (!response.ok) {
			throw new ExternalServiceError(
				"Figma",
				`读取文件失败（file key: ${input.ref}）`,
				{
					status: response.status,
				},
			);
		}

		return parseFigmaFile(await response.json());
	},
};

/** Normalise a Figma file JSON into a DesignPayload; pure, so fixed samples can test it. */
export function parseFigmaFile(json: unknown): DesignPayload {
	const file = asRecord(json);
	const colors: Record<string, string> = {};
	const fonts: Record<string, string> = {};

	for (const [id, rawStyle] of Object.entries(asRecord(file?.styles) ?? {})) {
		const style = asRecord(rawStyle);
		if (style === undefined) continue;

		const name =
			typeof style.name === "string" && style.name.length > 0 ? style.name : id;

		const hex = toHex(asRecord(style.fill));
		if (hex !== undefined && colors[name] === undefined) colors[name] = hex;

		const fontFamily = asFontFamily(asRecord(style.textStyle));
		if (fontFamily !== undefined && fonts[name] === undefined)
			fonts[name] = fontFamily;
	}

	const components: string[] = [];
	collectComponents(asRecord(file?.document), components, new Set<string>());

	return { colors, fonts, components, meta: toMeta(file) };
}

/** Depth-first walk of `document`, collecting de-duplicated frame and text names in order. */
function collectComponents(
	node: Readonly<Record<string, unknown>> | undefined,
	into: string[],
	seen: Set<string>,
): void {
	if (node === undefined) return;

	const { type, name, children } = node;
	if (
		typeof type === "string" &&
		COMPONENT_NODE_TYPES.has(type) &&
		typeof name === "string" &&
		name.trim().length > 0 &&
		!seen.has(name)
	) {
		seen.add(name);
		into.push(name);
	}

	if (!Array.isArray(children)) return;
	for (const child of children) collectComponents(asRecord(child), into, seen);
}

/** Figma fills: r/g/b as 0–1 floats become #rrggbb (alpha ignored). */
function toHex(
	fill: Readonly<Record<string, unknown>> | undefined,
): string | undefined {
	if (fill === undefined) return undefined;

	const { r, g, b } = fill;
	if (typeof r !== "number" || typeof g !== "number" || typeof b !== "number")
		return undefined;

	return `#${[r, g, b].map(toChannel).join("")}`;
}

function toChannel(part: number): string {
	const clamped = Math.min(1, Math.max(0, part));
	return Math.round(clamped * 255)
		.toString(16)
		.padStart(2, "0");
}

function asFontFamily(
	textStyle: Readonly<Record<string, unknown>> | undefined,
): string | undefined {
	const family = textStyle?.fontFamily;
	return typeof family === "string" && family.length > 0 ? family : undefined;
}

function toMeta(
	file: Readonly<Record<string, unknown>> | undefined,
): Record<string, string> {
	const meta: Record<string, string> = { provider: "figma" };

	for (const key of ["name", "version", "lastModified"] as const) {
		const value = file?.[key];
		if (typeof value === "string" && value.length > 0) meta[key] = value;
	}

	return meta;
}

function asRecord(
	value: unknown,
): Readonly<Record<string, unknown>> | undefined {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Readonly<Record<string, unknown>>)
		: undefined;
}
