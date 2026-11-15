import type { IncomingMessage, ServerResponse } from "node:http";
import { mimeOf } from "../../utils/mime.ts";

/**
 * CORS for the local service: only local origins are allowed.
 *
 * It used to be `*`, which let any web page read the original request from `GET /runs`,
 * download artifacts and POST /runs to burn model budget.
 */
const ALLOWED_ORIGIN = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/u;

function originOf(request?: IncomingMessage): string {
	const origin = request?.headers.origin;
	if (typeof origin === "string" && ALLOWED_ORIGIN.test(origin)) return origin;
	return "http://127.0.0.1";
}

export function send(
	response: ServerResponse,
	status: number,
	body: unknown,
	request?: IncomingMessage,
): void {
	if (body === undefined) {
		response.writeHead(status).end();
		return;
	}
	response.writeHead(status, {
		"content-type": "application/json; charset=utf-8",
		"access-control-allow-origin": originOf(request),
	});
	response.end(JSON.stringify(body));
}

export function sendFile(
	response: ServerResponse,
	name: string,
	contents: string | Buffer,
	request?: IncomingMessage,
): void {
	response.writeHead(200, {
		"content-type": mimeOf(name),
		"access-control-allow-origin": originOf(request),
	});
	response.end(contents);
}

export function cors(
	response: ServerResponse,
	request?: IncomingMessage,
): void {
	response.setHeader("access-control-allow-origin", originOf(request));
	response.setHeader("vary", "origin");
	response.setHeader(
		"access-control-allow-headers",
		"content-type, authorization, x-rendering-token",
	);
	response.setHeader(
		"access-control-allow-methods",
		"GET, POST, DELETE, OPTIONS",
	);
}

export async function readJson(
	request: IncomingMessage,
): Promise<Record<string, unknown>> {
	const chunks: Buffer[] = [];
	for await (const chunk of request) chunks.push(chunk as Buffer);
	const raw = Buffer.concat(chunks).toString("utf8");
	if (raw.trim().length === 0) return {};
	return JSON.parse(raw) as Record<string, unknown>;
}
