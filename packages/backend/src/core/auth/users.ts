import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";

/**
 * A person using the service.
 *
 * Runs, workspaces and history belong to a user; the catalogs (experts, skills, themes) are shared.
 */
export interface User {
	readonly id: string;
	readonly name: string;
	readonly createdAt: number;
	readonly disabled: boolean;
}

export interface UserStore {
	/** Create a user and return its plaintext token once; only its hash is stored. */
	create(name: string, token?: string): { user: User; token: string };
	/** Idempotently attach `token` to the user named `name` (used for the local default user). */
	ensure(name: string, token: string): User;
	/** Map an SSO identity to a local user without issuing a usable bearer token. */
	ensureExternal(name: string): User;
	byToken(token: string): User | undefined;
	list(): readonly User[];
	disable(id: string): boolean;
	count(): number;
}

const rowSchema = z.object({
	id: z.string(),
	name: z.string(),
	created_at: z.number(),
	disabled: z.number(),
});

/**
 * API tokens are 256-bit random values, so a keyed hash is enough: there is no dictionary to
 * brute-force, and an indexed lookup keeps authentication off the scrypt path (30ms per try).
 */
function digest(token: string): string {
	return createHash("sha256").update(token).digest("hex");
}

function toUser(row: z.infer<typeof rowSchema>): User {
	return {
		id: row.id,
		name: row.name,
		createdAt: row.created_at,
		disabled: row.disabled !== 0,
	};
}

export function createUserStore(db: DatabaseSync): UserStore {
	const insert = db.prepare(
		"INSERT INTO users (id, name, token_hash, created_at) VALUES (?, ?, ?, ?)",
	);
	const byHash = db.prepare(
		"SELECT id, name, created_at, disabled FROM users WHERE token_hash = ?",
	);
	const byName = db.prepare(
		"SELECT id, name, created_at, disabled FROM users WHERE name = ? ORDER BY created_at LIMIT 1",
	);
	const all = db.prepare(
		"SELECT id, name, created_at, disabled FROM users ORDER BY created_at",
	);
	const disable = db.prepare("UPDATE users SET disabled = 1 WHERE id = ?");
	const count = db.prepare("SELECT COUNT(*) AS n FROM users");

	return {
		create(name, token) {
			const id = randomUUID();
			const secret = token ?? `rk_${randomBytes(32).toString("base64url")}`;
			const createdAt = Date.now();
			insert.run(id, name.trim(), digest(secret), createdAt);
			return {
				user: { id, name: name.trim(), createdAt, disabled: false },
				token: secret,
			};
		},

		ensure(name, token) {
			const found = byHash.get(digest(token));
			if (found !== undefined) return toUser(rowSchema.parse(found));
			try {
				return this.create(name, token).user;
			} catch (error) {
				// Several workers bootstrap at once; the loser of the insert reads the winner's row.
				const again = byHash.get(digest(token));
				if (again !== undefined) return toUser(rowSchema.parse(again));
				throw error;
			}
		},

		ensureExternal(name) {
			const clean = name.trim();
			if (clean.length === 0 || clean.length > 128)
				throw new Error("SSO 用户标识不能为空且不能超过 128 个字符");
			const existing = byName.get(clean);
			if (existing !== undefined) return toUser(rowSchema.parse(existing));
			// Deterministic id makes concurrent first logins from one identity converge on one row.
			// The stored token hash is for a random secret that is never returned or persisted.
			const id = `sso_${createHash("sha256").update(clean).digest("hex").slice(0, 24)}`;
			const createdAt = Date.now();
			try {
				insert.run(
					id,
					clean,
					digest(`external:${randomBytes(32).toString("base64url")}`),
					createdAt,
				);
			} catch (error) {
				const again = byName.get(clean);
				if (again !== undefined) return toUser(rowSchema.parse(again));
				throw error;
			}
			return { id, name: clean, createdAt, disabled: false };
		},

		byToken(token) {
			// Tokens predating accounts have no prefix; length is the only cheap pre-filter.
			if (token.length < 16) return undefined;
			const found = byHash.get(digest(token));
			if (found === undefined) return undefined;
			const user = toUser(rowSchema.parse(found));
			return user.disabled ? undefined : user;
		},

		list() {
			return (all.all() as unknown[]).map((row) =>
				toUser(rowSchema.parse(row)),
			);
		},

		disable(id) {
			return Number(disable.run(id).changes) > 0;
		},

		count() {
			const row = count.get() as { n: number } | undefined;
			return row?.n ?? 0;
		},
	};
}
