import { ExternalServiceError } from "../../run/errors.ts";
import type {
	DesignFetchInput,
	DesignPayload,
	DesignProvider,
} from "./types.ts";

/**
 * Penpot integration (open source, self-hosted).
 *
 * Penpot exposes a single RPC entry on the REST side; reading a file means sending a command:
 * `POST {baseUrl}/api/rpc/command/get-file`，body `{"file-id": "<ref>"}`，
 * Auth uses a personal access token: `Authorization: Token <token>` (not Bearer).
 * Self-hosting means baseUrl must come from the caller; no default domain is guessed.
 */
export const penpotProvider: DesignProvider = {
	id: "penpot",
	title: "Penpot（开源自托管）",
	available: true,
	credentials: ["PENPOT_TOKEN"],
	async fetch(input: DesignFetchInput): Promise<DesignPayload> {
		const baseUrl = (input.baseUrl ?? "").replace(/\/+$/u, "");
		if (baseUrl.length === 0) {
			throw new Error("自托管地址必填（如 https://penpot.example.com）");
		}

		const token = input.token ?? "";
		if (token.length === 0)
			throw new Error("缺少 PENPOT_TOKEN：Penpot 个人访问令牌");

		const response = await fetch(`${baseUrl}/api/rpc/command/get-file`, {
			// Never hang forever when the remote does not answer.
			signal: AbortSignal.any([
				...(input.signal ? [input.signal] : []),
				AbortSignal.timeout(20_000),
			]),
			method: "POST",
			headers: {
				"content-type": "application/json",
				authorization: `Token ${token}`,
			},
			body: JSON.stringify({ "file-id": input.ref }),
		});

		if (!response.ok) {
			throw new ExternalServiceError(
				"Penpot",
				`读取失败${await snippet(response)}`,
				{
					status: response.status,
				},
			);
		}

		return parsePenpotFile(await response.json());
	},
};

/**
 * Normalise a get-file response into a DesignPayload.
 *
 * - `pages[].objects` is a uuid → shape dictionary; frame and text names form the component list.
 * - 0–1 fills become #rrggbb and keep the shape name as the key, so they match the design file.
 */
export function parsePenpotFile(json: unknown): DesignPayload {
	const file = isRecord(json) ? json : {};
	const pages = pagesOf(file);
	const components: string[] = [];
	const colors: Record<string, string> = {};

	for (const page of pages) {
		for (const object of objectsOf(page)) {
			const name = typeof object.name === "string" ? object.name.trim() : "";

			if (
				(object.type === "frame" || object.type === "text") &&
				name.length > 0
			) {
				components.push(name);
			}

			for (const [key, hex] of fillColors(object, name)) colors[key] = hex;
		}
	}

	const meta: Record<string, string> = {};
	if (typeof file.name === "string" && file.name.length > 0)
		meta.name = file.name;
	if (typeof file.id === "string" && file.id.length > 0) meta.id = file.id;
	meta.pages = String(pages.length);

	return { colors, fonts: {}, components: [...new Set(components)], meta };
}

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** get-file puts pages under `data`; single-page exports may give `pages` directly. Accept both. */
function pagesOf(file: Json): readonly unknown[] {
	if (Array.isArray(file.pages)) return file.pages;
	const data = file.data;
	return isRecord(data) && Array.isArray(data.pages) ? data.pages : [];
}

/** objects is keyed by uuid; a plain array is tolerated too. */
function objectsOf(page: unknown): readonly Json[] {
	if (!isRecord(page)) return [];
	if (Array.isArray(page.objects)) return page.objects.filter(isRecord);
	const objects = page.objects;
	return isRecord(objects) ? Object.values(objects).filter(isRecord) : [];
}

/**
 * Every fill colour of one shape.
 *
 * Penpot fill shapes are unstable: a solid colour may be bare `{r,g,b}` channels,
 * or wrapped in `color` / `fillColor`; gradients are skipped when no channels are available.
 * opendesign.ts reuses this, so both providers must convert to #rrggbb and key names identically.
 */
export function fillColors(
	object: Record<string, unknown>,
	name: string,
): readonly (readonly [string, string])[] {
	const fills = Array.isArray(object.fills) ? object.fills : [];
	const found: (readonly [string, string])[] = [];

	for (const fill of fills) {
		if (!isRecord(fill)) continue;

		const hex =
			toHex(fill) ??
			(isRecord(fill.color) ? toHex(fill.color) : undefined) ??
			(isRecord(fill.fillColor) ? toHex(fill.fillColor) : undefined);
		if (hex === undefined) continue;

		found.push([colorKey(name, found.length), hex]);
	}

	return found;
}

/** 0–1 three channels → #rrggbb. Alpha never becomes a token: tokens express solid colours. */
function toHex(channel: Json): string | undefined {
	const { r, g, b } = channel;
	if (typeof r !== "number" || typeof g !== "number" || typeof b !== "number")
		return undefined;

	const byte = (part: number) =>
		Math.round(clamp01(part) * 255)
			.toString(16)
			.padStart(2, "0");
	return `#${byte(r)}${byte(g)}${byte(b)}`;
}

function clamp01(part: number): number {
	return Math.min(1, Math.max(0, part));
}

/** Non-ASCII names such as button labels strip to nothing and fall back to `color`; an index separates multiple fills. */
function colorKey(name: string, index: number): string {
	const slug = name
		.toLowerCase()
		.replace(/[^a-z0-9]+/gu, "-")
		.replace(/^-+|-+$/gu, "")
		.slice(0, 32);
	const base = slug.length > 0 ? slug : "color";
	return index === 0 ? `${base}-fill` : `${base}-fill-${index + 1}`;
}

async function snippet(response: Response): Promise<string> {
	const text = await response.text().catch(() => "");
	const flat = text.replace(/\s+/gu, " ").trim();
	return flat.length === 0 ? "" : `：${flat.slice(0, 200)}`;
}
