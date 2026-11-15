import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { LoadOptions } from "./config.ts";

// This is the sole package-position-to-workspace mapping. Composition entry points
// pass this root into services; core modules never infer it from their own depth.
const ROOT = resolve(fileURLToPath(new URL("../../../", import.meta.url)));

export function workspaceRoot(): string {
	return ROOT;
}

/** Default to the root configuration; explicit CLI paths belong to the caller. */
export function workspaceConfig(configFile?: string): LoadOptions {
	return {
		cwd: ROOT,
		root: ROOT,
		...(configFile === undefined
			? {}
			: {
					configFile: resolve(
						process.env.INIT_CWD ?? process.cwd(),
						configFile,
					),
				}),
	};
}
