import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
	} catch {}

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

/** Read the token from `Authorization: Bearer`. */
export function presentedToken(request: Request): string | undefined {
	const authorization = request.headers.get("authorization");
	if (authorization !== null) {
		const match = /^Bearer\s+(.+)$/iu.exec(authorization);
		if (match?.[1]) return match[1].trim();
	}

	return undefined;
}

/** Write check: a mismatched token gets 401 and tells the caller where to find it. */
export function authorized(request: Request, expected: string): boolean {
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

function headerValue(request: Request, name: string): string | undefined {
	const value = request.headers.get(name.toLowerCase())?.trim();
	return value !== undefined && value.length > 0 ? value : undefined;
}

/** SSO identity headers are only accepted from a trusted proxy or with a shared secret. */
export interface SsoOptions {
	/** Header carrying the authenticated person's stable identity (for example an employee id or UPN). */
	readonly header: string;
	/** Optional shared secret header set/verified by the SSO gateway. */
	readonly secretHeader?: string;
	readonly secret?: string;
	/** Optional header/value that marks a person as administrator. */
	readonly adminHeader?: string;
	readonly adminValue?: string;
	/** Proxy addresses allowed to supply the identity header when no shared secret is configured. */
	readonly trustedProxies?: readonly string[];
}

export interface Auth {
	readonly users: UserStore;
	authenticate(
		request: Request,
		remoteAddress?: string | null,
	): User | undefined;
	/** Global settings, catalogs and user management are admin work. */
	isAdmin(request: Request, remoteAddress: string | null): boolean;
	/** Local browser bootstrap: loopback callers get the workspace token when no admin token is configured. */
	bootstrapToken(remoteAddress: string | null): string | undefined;
}

/**
 * Token authentication.
 *
 * A user token identifies the person; the workspace token from `server-token` is the local
 * default user's token. `RENDERING_ADMIN_TOKEN` turns administration into a real credential,
 * otherwise loopback is trusted the way a single-user local install expects.
 *
 * For intranet SSO, a reverse proxy can present the authenticated person in a trusted header
 * (`RENDERING_SSO_HEADER`). The header is accepted only from configured trusted proxy addresses
 * or together with a shared secret. SSO disables the local bootstrap token and loopback admin
 * trust, so everyone behind the proxy is authenticated as their own user.
 */
export function createAuth(input: {
	readonly users: UserStore;
	readonly workspaceRoot: string;
	readonly adminToken?: string;
	readonly sso?: SsoOptions;
}): Auth {
	const adminToken = input.adminToken?.trim();
	const remoteAdmin = adminToken !== undefined && adminToken.length > 0;
	const ssoHeader = input.sso?.header.trim().toLowerCase();
	const sso =
		ssoHeader !== undefined && ssoHeader.length > 0
			? {
					header: ssoHeader,
					secretHeader:
						input.sso?.secretHeader?.trim().toLowerCase() ||
						"x-rendering-sso-secret",
					secret: input.sso?.secret?.trim() || undefined,
					adminHeader:
						input.sso?.adminHeader?.trim().toLowerCase() || undefined,
					adminValue: input.sso?.adminValue?.trim() || undefined,
					trustedProxies: (input.sso?.trustedProxies ?? [])
						.map((item) => item.trim())
						.filter((item) => item.length > 0),
				}
			: undefined;

	function ssoRequestAllowed(
		request: Request,
		remoteAddress: string | null | undefined,
	): boolean {
		if (sso === undefined) return false;
		if (sso.secret !== undefined) {
			const provided = headerValue(request, sso.secretHeader);
			return (
				provided !== undefined &&
				provided.length === sso.secret.length &&
				timingSafeEqual(provided, sso.secret)
			);
		}
		if (sso.trustedProxies.length > 0)
			return sso.trustedProxies.includes(remoteAddress ?? "");
		return loopback(remoteAddress);
	}

	function ssoIdentity(
		request: Request,
		remoteAddress: string | null | undefined,
	): { readonly user: User; readonly admin: boolean } | undefined {
		if (sso === undefined || !ssoRequestAllowed(request, remoteAddress))
			return undefined;
		const identity = headerValue(request, sso.header);
		// Accept employee ids, UPNs and CJK names, but never paths, control characters or wildcards.
		if (
			identity === undefined ||
			!/^[\p{Letter}\p{Number}][\p{Letter}\p{Number}_.@-]{0,127}$/u.test(
				identity,
			)
		)
			return undefined;
		let user: User;
		try {
			user = input.users.ensureExternal(identity);
		} catch {
			return undefined;
		}
		if (user.disabled) return undefined;
		const admin =
			sso.adminHeader !== undefined &&
			sso.adminValue !== undefined &&
			headerValue(request, sso.adminHeader)?.toLowerCase() ===
				sso.adminValue.toLowerCase();
		return { user, admin };
	}

	return {
		users: input.users,
		authenticate(request, remoteAddress) {
			// Behind an SSO gateway the injected identity is authoritative; a stale local token
			// left in localStorage must not silently switch the person to another workspace.
			const identity = ssoIdentity(request, remoteAddress);
			if (identity !== undefined) return identity.user;
			const token = presentedToken(request);
			return token === undefined ? undefined : input.users.byToken(token);
		},
		isAdmin(request, remoteAddress) {
			if (remoteAdmin && authorized(request, adminToken)) return true;
			if (sso !== undefined)
				return ssoIdentity(request, remoteAddress)?.admin === true;
			return !remoteAdmin && loopback(remoteAddress);
		},
		bootstrapToken(remoteAddress) {
			// With SSO or a remote admin credential, the browser must never receive the local
			// default token just because the reverse proxy connects from loopback.
			if (sso !== undefined || remoteAdmin || !loopback(remoteAddress))
				return undefined;
			return readToken(input.workspaceRoot);
		},
	};
}

function loopback(address: string | null | undefined): boolean {
	return (
		address === "127.0.0.1" ||
		address === "::1" ||
		address === "::ffff:127.0.0.1"
	);
}
