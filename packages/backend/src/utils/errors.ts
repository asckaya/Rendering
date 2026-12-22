/**
 * Node's file and process errors carry a string code; the domain only needs a few of them.
 *
 * `ENOENT` is "nothing is there yet", which a store that starts empty answers with an empty
 * value; `EEXIST` and `ESRCH` appear where a cached package or a dead process is expected.
 */
export function hasCode(error: unknown, code: string): boolean {
	return (
		typeof error === "object" &&
		error !== null &&
		"code" in error &&
		error.code === code
	);
}

export function isMissingPath(error: unknown): boolean {
	return hasCode(error, "ENOENT");
}
