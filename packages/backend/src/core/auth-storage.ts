import {
	chmodSync,
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";

/** pi credential format: one record per provider. */
export interface Credential {
	readonly type: "api_key" | "oauth";
	readonly key?: string;
}

export type AuthFile = Record<string, Credential>;

/** Credential location matches pi: <agentDir>/auth.json. */
export function authPath(agentDir: string): string {
	return join(agentDir, "auth.json");
}

export function readAuth(agentDir: string): AuthFile {
	const path = authPath(agentDir);
	if (!existsSync(path)) return {};
	const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
		throw new Error("凭据文件格式错误");
	return parsed as AuthFile;
}

/** Write one provider key with file mode 0600. */
export function setCredential(
	agentDir: string,
	provider: string,
	key: string,
): void {
	const store = readAuth(agentDir);
	mkdirSync(agentDir, { recursive: true });

	const next: AuthFile = { ...store, [provider]: { type: "api_key", key } };
	const path = authPath(agentDir);
	const temporary = `${path}.tmp`;
	writeFileSync(temporary, `${JSON.stringify(next, null, 2)}\n`, {
		encoding: "utf8",
		mode: 0o600,
	});
	chmodSync(temporary, 0o600);
	renameSync(temporary, path);
}

export function hasCredential(agentDir: string, provider: string): boolean {
	const entry = readAuth(agentDir)[provider];
	return entry !== undefined && (entry.key ?? "").length > 0;
}

/** Startup check: missing credentials name exactly which entry to add. */
export function assertCredential(agentDir: string, provider: string): void {
	if (hasCredential(agentDir, provider)) return;
	throw new Error(
		`缺少 provider「${provider}」的凭据。运行：pnpm auth:set ${provider}（写入 ${authPath(agentDir)}）`,
	);
}
