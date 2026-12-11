import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
	type Artifact,
	artifactBytes,
	collectBundleArtifacts,
	writeArtifacts,
} from "../core/run/artifacts.ts";
import { statePaths } from "../core/run/state-paths.ts";
import { isMissingPath } from "../utils/errors.ts";
import type { Snapshot } from "./artifact-service.ts";
/** A content-addressed, immutable draft. It never changes history status or the project-latest pointer. */
export async function stageRunPreview(input: {
	root: string;
	id: string;
	workspace: string;
	artifacts: readonly Artifact[];
	directory?: string;
	entry?: string;
}) {
	const artifacts = [
		...input.artifacts,
		...(input.directory
			? await collectBundleArtifacts(join(input.workspace, input.directory))
			: []),
	];
	const metadata: Snapshot = {
		version: 1,
		runId: input.id,
		resourceRoot: input.directory ? "app" : "",
		...(input.entry ? { previewEntry: input.entry } : {}),
		files: artifacts.map((artifact) => ({
			name: artifact.name,
			kind: artifact.kind,
			bytes: artifactBytes(artifact).byteLength,
			sha256: createHash("sha256")
				.update(artifactBytes(artifact))
				.digest("hex"),
		})),
	};
	const body = JSON.stringify(metadata);
	const revision = createHash("sha256").update(body).digest("hex").slice(0, 24);
	const root = statePaths(input.root).run(input.id);
	const directory = join(root, "previews", revision);
	await mkdir(directory, { recursive: true, mode: 0o700 });
	let existing: string | undefined;
	try {
		existing = await readFile(join(directory, "delivery.json"), "utf8");
	} catch (error) {
		if (!isMissingPath(error)) throw error;
	}
	if (existing !== undefined && existing !== body)
		throw new Error("草稿快照校验不一致");
	if (existing === undefined) {
		await writeArtifacts(join(directory, "artifacts"), artifacts);
		await writeFile(join(directory, "delivery.json"), body, {
			flag: "wx",
			mode: 0o600,
		});
	}
	await writeFile(
		join(root, "preview.json.tmp"),
		JSON.stringify({ revision }),
		{ mode: 0o600 },
	);
	await rename(join(root, "preview.json.tmp"), join(root, "preview.json"));
}
