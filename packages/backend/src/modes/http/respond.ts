import type { IncomingMessage } from "node:http";
import type { HttpBindings } from "@hono/node-server";
import type { Context, Next } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { User } from "../../core/auth/users.ts";
import { mimeOf } from "../../utils/mime.ts";

/** The Node request and response behind a Hono context, plus the authenticated caller. */
export interface HttpEnv {
	readonly Bindings: HttpBindings;
	readonly Variables: {
		readonly user: User;
	};
}

/**
 * CORS for the local service: only local origins are allowed.
 *
 * It used to be `*`, which let any web page read the original request from `GET /runs`,
 * download artifacts and POST /runs to burn model budget.
 */
const ALLOWED_ORIGIN = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/u;

/** The request's origin when it is local, otherwise the loopback default. */
export function allowedOrigin(request?: IncomingMessage): string {
	const origin = request?.headers.origin;
	if (typeof origin === "string" && ALLOWED_ORIGIN.test(origin)) return origin;
	return "http://127.0.0.1";
}

/** A JSON body larger than this is a mistake or an attack, not a document. */
const DEFAULT_JSON_LIMIT = 256 * 1024;
export const ATTACHMENT_JSON_LIMIT = 25 * 1024 * 1024;
export const IMPORTED_TOKENS_JSON_LIMIT = 4 * 1024 * 1024;

/** Apply the same origin policy to every API response. */
export function cors(c: Context<HttpEnv>, next: Next): Promise<void> {
	c.header("access-control-allow-origin", allowedOrigin(c.env.incoming));
	c.header("vary", "origin");
	c.header("access-control-allow-headers", "content-type, authorization");
	c.header("access-control-allow-methods", "GET, POST, DELETE, OPTIONS");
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
