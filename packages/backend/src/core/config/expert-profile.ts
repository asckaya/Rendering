import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** Role contracts: `config/experts/<id>/AGENTS.md`, reviewed like code and edited from the app. */
const PROFILE_FILE = "AGENTS.md";
const MAX_PROFILE_BYTES = 64 * 1024;
const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/u;

export class ExpertProfileError extends Error {
	readonly status: number;

	constructor(message: string, status = 400) {
		super(message);
		this.name = "ExpertProfileError";
		this.status = status;
	}
}

/** Reject ids that could escape the profile directory; expert ids are lowercase slugs. */
export function assertExpertId(id: string): string {
	if (!ID_PATTERN.test(id))
		throw new ExpertProfileError(
			`专家标识只能用 1–64 位小写字母、数字与连字符：${id}`,
		);
	return id;
}

function expertProfilePath(root: string, id: string): string {
	return join(root, assertExpertId(id), PROFILE_FILE);
}

/** All profiles in one pass: one readdir, one read per expert instead of a stat storm. */
export async function loadExpertProfiles(
	root: string,
): Promise<ReadonlyMap<string, string>> {
	const entries = await readdir(root, { withFileTypes: true }).catch(
		(error: unknown) => {
			if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
			throw error;
		},
	);
	const profiles = await Promise.all(
		entries
			.filter((entry) => entry.isDirectory() && ID_PATTERN.test(entry.name))
			.map(async (entry) => {
				const text = await readFile(
					join(root, entry.name, PROFILE_FILE),
					"utf8",
				).catch((error: unknown) => {
					if ((error as NodeJS.ErrnoException).code === "ENOENT")
						return undefined;
					throw error;
				});
				return [entry.name, text?.trim() ?? ""] as const;
			}),
	);
	return new Map(profiles.filter(([, text]) => text.length > 0));
}

/** Empty string when the expert has no profile yet; a missing file is not an error. */
export async function readExpertProfile(
	root: string,
	id: string,
): Promise<string> {
	const text = await readFile(expertProfilePath(root, id), "utf8").catch(
		(error: unknown) => {
			if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
			throw error;
		},
	);
	return text.trim();
}

export async function writeExpertProfile(
	root: string,
	id: string,
	text: string,
): Promise<string> {
	const trimmed = normalize(text);
	await mkdir(join(root, assertExpertId(id)), { recursive: true });
	await writeFile(expertProfilePath(root, id), `${trimmed}\n`, "utf8");
	return trimmed;
}

export async function removeExpertProfile(
	root: string,
	id: string,
): Promise<boolean> {
	const path = expertProfilePath(root, id);
	const existed = await readFile(path, "utf8").then(
		() => true,
		() => false,
	);
	await rm(path, { force: true });
	return existed;
}

/** A profile is prompt text: too large or empty both mean the role contract is missing. */
function normalize(text: string): string {
	const trimmed = text.trim();
	if (trimmed.length === 0) throw new ExpertProfileError("专家说明不能为空");
	if (Buffer.byteLength(trimmed, "utf8") > MAX_PROFILE_BYTES)
		throw new ExpertProfileError("专家说明不能超过 64 KiB");
	return trimmed;
}
