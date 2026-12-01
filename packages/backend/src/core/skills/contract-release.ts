import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { statePaths } from "../run/state-paths.ts";
import {
	contractFingerprint,
	validateContractRegistry,
} from "./skill-contracts.ts";

export const releasePointerSchema = z
	.object({
		revision: z.string().regex(/^[a-f0-9]{64}$/u),
		planId: z.string().uuid(),
	})
	.strict();

/** One atomic pointer selects an immutable, hash-verified registry. No mutable file fallback. */
export async function loadContractRelease(root: string) {
	let pointerText: string;
	try {
		pointerText = await readFile(statePaths(root).contractCurrent, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
		try {
			return validateContractRegistry(
				parse(
					await readFile(join(root, "config/ontology/contracts.yaml"), "utf8"),
				),
			);
		} catch (missing) {
			if ((missing as NodeJS.ErrnoException).code === "ENOENT")
				return undefined;
			throw missing;
		}
	}
	const pointer = releasePointerSchema.parse(JSON.parse(pointerText));
	const graph = validateContractRegistry(
		JSON.parse(
			await readFile(
				join(statePaths(root).contractReleases, `${pointer.revision}.json`),
				"utf8",
			),
		),
	);
	if (contractFingerprint(graph) !== pointer.revision)
		throw new Error("规范契约快照损坏，禁止回退到旧配置");
	return graph;
}
