import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { dirname, join } from "node:path";
import type { User, UserStore } from "../../core/auth/users.ts";

/**
 * Local service token.
 *
 * The service listens on 127.0.0.1 only, but any local process (including any web page's fetch) can reach it:
 * read the original request, download artifacts, POST /runs and burn model budget. Writes therefore need a token.
 *
 * The token lives in `.rendering/projects/server-token` with mode 0600 and survives restarts,
 * so it never has to be copied again.
 */
export function issueToken(workspaceRoot: string): string {
	const path = join(workspaceRoot, "server-token");

	try {
		const existing = readFileSync(path, "utf8").trim();
		if (existing.length >= 24) return existing;
	} catch {
		// Generate when missing.
	}

	const token = randomBytes(24).toString("base64url");
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, `${token}\n`, { encoding: "utf8", mode: 0o600 });
	return token;
}

export function readToken(workspaceRoot: string): string | undefined {
	const path = join(workspaceRoot, "server-token");
	if (!existsSync(path)) return undefined;
	try {
		return readFileSync(path, "utf8").trim();
	} catch {
		return undefined;
	}
}

/** Read the token from `Authorization: Bearer` or `x-rendering-token`. */
export function presentedToken(request: IncomingMessage): string | undefined {
	const header = request.headers["x-rendering-token"];
	if (typeof header === "string" && header.length > 0) return header;

	const authorization = request.headers.authorization;
	if (typeof authorization === "string") {
		const match = /^Bearer\s+(.+)$/iu.exec(authorization);
		if (match?.[1]) return match[1].trim();
	}

	return undefined;
}

/** Write check: a mismatched token gets 401 and tells the caller where to find it. */
export function authorized(
	request: IncomingMessage,
	expected: string,
): boolean {
	const provided = presentedToken(request);
	if (provided === undefined) return false;
	// Reject differing lengths up front, since timingSafeEqual throws on them.
	if (provided.length !== expected.length) return false;
	return timingSafeEqual(provided, expected);
}

function timingSafeEqual(a: string, b: string): boolean {
	let diff = 0;
	for (let index = 0; index < a.length; index += 1) {
		diff |= a.charCodeAt(index) ^ b.charCodeAt(index);
	}
	return diff === 0;
}

export interface Auth {
	readonly users: UserStore;
	authenticate(request: IncomingMessage): User | undefined;
	/** Global settings, catalogs and user management are admin work. */
	isAdmin(request: IncomingMessage): boolean;
	/** Local browser bootstrap: loopback callers get the workspace token when no admin token is configured. */
	bootstrapToken(request: IncomingMessage): string | undefined;
}

/**
 * Token authentication.
 *
 * A user token identifies the person; the workspace token from `server-token` is the local
 * default user's token. `RENDERING_ADMIN_TOKEN` turns administration into a real credential,
 * otherwise loopback is trusted the way a single-user local install expects.
 */
export function createAuth(input: {
	readonly users: UserStore;
	readonly workspaceRoot: string;
	readonly adminToken?: string;
}): Auth {
	const adminToken = input.adminToken?.trim();
	const remoteAdmin = adminToken !== undefined && adminToken.length > 0;
	return {
		users: input.users,
		authenticate(request) {
			const token = presentedToken(request);
			return token === undefined ? undefined : input.users.byToken(token);
		},
		isAdmin(request) {
			return remoteAdmin ? authorized(request, adminToken) : loopback(request);
		},
		bootstrapToken(request) {
			if (remoteAdmin || !loopback(request)) return undefined;
			return readToken(input.workspaceRoot);
		},
	};
}

function loopback(request: IncomingMessage): boolean {
	const address = request.socket.remoteAddress;
	return (
		address === "127.0.0.1" ||
		address === "::1" ||
		address === "::ffff:127.0.0.1"
	);
}
