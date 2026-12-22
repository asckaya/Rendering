import type { Context, Next } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { User } from "../../core/auth/users.ts";
import { mimeOf } from "../../utils/mime.ts";

/** Connection metadata from Bun's server plus the authenticated caller. */
export interface HttpEnv {
	readonly Bindings: {
		readonly remoteAddress: string | null;
		readonly localPort: number;
	};
	readonly Variables: {
		readonly user: User;
	};
}

/**
 * CORS for the local service: only local origins are allowed. A wildcard would let any web
 * page read runs, download artifacts and start runs on the user's budget.
 */
const ALLOWED_ORIGIN = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/u;

function firstHeader(value: string | null): string | undefined {
	const trimmed = value?.split(",")[0]?.trim();
	return trimmed !== undefined && trimmed.length > 0 ? trimmed : undefined;
}

/** Request origin, honouring the reverse proxy's forwarded scheme and host. */
export function requestOrigin(request?: Request): string {
	const forwardedProto = firstHeader(
		request?.headers.get("x-forwarded-proto") ?? null,
	)?.toLowerCase();
	const proto =
		forwardedProto === "https" || forwardedProto === "http"
			? forwardedProto
			: request !== undefined
				? new URL(request.url).protocol.replace(/:$/u, "")
				: "http";
	const host =
		firstHeader(request?.headers.get("x-forwarded-host") ?? null) ??
		firstHeader(request?.headers.get("host") ?? null) ??
		(request !== undefined ? new URL(request.url).host : "127.0.0.1");
	return `${proto}://${host}`;
}

/** The request's origin when it is local or same-origin, otherwise the loopback default. */
export function allowedOrigin(request?: Request): string {
	const origin = request?.headers.get("origin");
	if (
		origin &&
		(ALLOWED_ORIGIN.test(origin) || origin === requestOrigin(request))
	)
		return origin;
	return "http://127.0.0.1";
}

/** A JSON body larger than this is a mistake or an attack, not a document. */
const DEFAULT_JSON_LIMIT = 256 * 1024;
export const ATTACHMENT_JSON_LIMIT = 25 * 1024 * 1024;
export const IMPORTED_TOKENS_JSON_LIMIT = 4 * 1024 * 1024;

/** Apply the same origin policy to every API response. */
export function cors(c: Context<HttpEnv>, next: Next): Promise<void> {
	c.header("access-control-allow-origin", allowedOrigin(c.req.raw));
	c.header("vary", "origin");
	c.header(
		"access-control-allow-headers",
		"content-type, authorization, last-event-id",
	);
	c.header(
		"access-control-allow-methods",
		"GET, POST, PUT, PATCH, DELETE, OPTIONS",
	);
	return next();
}

/** JSON response with the transport's one error/success shape. */
export function send(
	c: Context<HttpEnv>,
	status: number,
	body?: unknown,
): Response {
	const headers = new Headers(c.res.headers);
	if (body === undefined) return new Response(null, { status, headers });
	headers.set("content-type", "application/json; charset=utf-8");
	return new Response(JSON.stringify(body), { status, headers });
}

export function sendFile(
	c: Context<HttpEnv>,
	name: string,
	contents: string | Buffer,
): Response {
	const headers = new Headers(c.res.headers);
	headers.set("content-type", mimeOf(name));
	return new Response(contents, { status: 200, headers });
}

/** Reject an oversized body before reading it into memory. */
export function jsonBodyLimit(
	maxSize = DEFAULT_JSON_LIMIT,
	tooLargeStatus: 400 | 413 = 413,
): ReturnType<typeof bodyLimit> {
	return bodyLimit({
		maxSize,
		onError: (c) =>
			send(c, tooLargeStatus, {
				error: `请求体超过 ${Math.round(maxSize / 1024)} KiB`,
				...(tooLargeStatus === 413 ? { code: "PAYLOAD_TOO_LARGE" } : {}),
			}),
	});
}

export function isJsonObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function readJson(
	c: Context<HttpEnv>,
): Promise<Record<string, unknown>> {
	const raw = await c.req.text();
	if (raw.trim().length === 0) return {};
	const parsed: unknown = JSON.parse(raw);
	if (!isJsonObject(parsed)) throw new SyntaxError("请求体必须是 JSON 对象");
	return parsed;
}
