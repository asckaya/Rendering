import { createHash } from "node:crypto";
import { readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import {
	archiveArtifacts,
	artifactBytes,
	collectBundleArtifacts,
	writeArtifacts,
} from "../core/run/artifacts.ts";
import type { EventBus } from "../core/run/event-bus.ts";
import type { RunStore, RunSummary } from "../core/run/run-store.ts";
import { isMissingPath } from "../utils/errors.ts";
import type { Snapshot } from "./artifact-service.ts";
import { collectProjectSource } from "./project-source.ts";
import type { RunOutcome } from "./rendering-service.ts";

/**
 * The workspace is one run's scratch area, but the ledger, the project file and the delivered
 * page are shared by every run in the project. Leftovers outside that set belong to an earlier
 * run: a stage that this run skipped would otherwise read the previous run's structure or spec
 * as if it were its own.
 */
async function clearRunOutputs(
	workspace: string,
	artifactsDir: string,
): Promise<void> {
	const retained = new Set([
		basename(artifactsDir),
		"delivery.json",
		"ledger",
		"project.json",
	]);
	for (const entry of await readdir(workspace))
		if (!retained.has(entry))
			await rm(join(workspace, entry), { recursive: true, force: true });
}

/** A new run must not inherit the previous run's design documents or build output. */
export function resetWorkspace(
	workspace: string,
	artifactsDir: string,
): Promise<void> {
	return clearRunOutputs(workspace, artifactsDir);
}

/** Files, immutable snapshot and database commit precede the only completion event. */
export async function deliverRun(input: {
	id: string;
	result: RunOutcome["result"];
	workspace: string;
	projectDir?: string;
	artifactsDir: string;
	snapshotDir: string;
	summary: RunSummary;
	store: RunStore;
	bus: EventBus;
	keepWorkspace?: boolean;
	beforeFinish?: () => Promise<void>;
}): Promise<RunOutcome> {
	const {
		id,
		result,
		workspace,
		artifactsDir,
		snapshotDir,
		store,
		bus,
		summary,
	} = input;
	const artifacts = [...result.state.artifacts];
	if (result.state.artifactDir)
		artifacts.push(
			...(await collectBundleArtifacts(
				join(workspace, result.state.artifactDir),
			)),
		);
	artifacts.push(...(await collectProjectSource(workspace)));
	artifacts.push(await archiveArtifacts(artifacts));
	const snapshotArtifacts = join(snapshotDir, "artifacts");
	try {
		await readFile(join(snapshotDir, "delivery.json"));
		throw new Error("该运行已有不可变交付，不能覆盖");
	} catch (error) {
		if (!isMissingPath(error)) throw error;
	}
	// A previous failed attempt may have written only part of the snapshot.
	// Finish a fresh staging tree before replacing any uncommitted files.
	const snapshotStage = join(snapshotDir, ".delivery-staging");
	await rm(snapshotStage, { recursive: true, force: true });
	await writeArtifacts(snapshotStage, artifacts);
	await rm(snapshotArtifacts, { recursive: true, force: true });
	await rename(snapshotStage, snapshotArtifacts);
	const delivery = {
		dir: snapshotArtifacts,
		files: artifacts.map((file) => join(snapshotArtifacts, file.name)),
	};
	const metadata: Snapshot = {
		version: 1,
		runId: id,
		resourceRoot: result.state.artifactDir ? "app" : "",
		...(result.state.previewEntry
			? { previewEntry: result.state.previewEntry }
			: {}),
		files: artifacts.map((artifact) => ({
			name: artifact.name,
			kind: artifact.kind,
			bytes: artifactBytes(artifact).byteLength,
			sha256: createHash("sha256")
				.update(artifactBytes(artifact))
				.digest("hex"),
		})),
	};
	const serialized = `${JSON.stringify(metadata, null, 2)}\n`;
	await writeFile(join(snapshotDir, "delivery.json"), serialized, {
		flag: "wx",
	});

	// Stage the project copy; the pointer changes only after a complete copy exists.
	const projectDir = input.projectDir ?? workspace;
	const stage = join(projectDir, `.delivery-${id}`);
	await writeArtifacts(stage, artifacts);
	await rm(artifactsDir, { recursive: true, force: true });
	await rename(stage, artifactsDir);
	const pointer = join(projectDir, `.delivery-${id}.json`);
	await writeFile(pointer, serialized);
	await rename(pointer, join(projectDir, "delivery.json"));

	store.addArtifacts(
		id,
		metadata.files.map((file) => ({
			name: file.name,
			kind: file.kind,
			bytes: file.bytes,
			path: join(snapshotArtifacts, file.name),
		})),
	);
	if (input.keepWorkspace === false)
		await clearRunOutputs(workspace, artifactsDir);
	await input.beforeFinish?.();
	store.finish(id, { endedAt: Date.now(), durationMs: result.ms, summary });
	const usage = store.get(id)?.usage;
	bus.emit({
		type: "run:done",
		ms: result.ms,
		files: metadata.files.map((file) => file.name),
		...(usage === undefined ? {} : { usage }),
	});
	return { id, result, files: delivery.files, workspace };
}
