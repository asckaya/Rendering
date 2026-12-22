import { expect, it } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unzipSync } from "fflate";
import {
	type Artifact,
	archiveArtifacts,
	artifactBytes,
	writeArtifacts,
} from "../src/core/run/artifacts.ts";

it.each(["C:/page.html", "z:page.html", "a\\b", "../page.html", "/page.html"])(
	"rejects unsafe archive paths on every host: %s",
	async (name) => {
		await expect(
			archiveArtifacts([{ name, kind: "html", contents: "" }]),
		).rejects.toThrow("非法产物名");
	},
);

it("packages Buffer screenshots restored from a JSON checkpoint without recursive ZIP traversal", async () => {
	const bytes = Buffer.alloc(180000, 137);
	const restored: Artifact[] = JSON.parse(
		JSON.stringify([
			{ name: "review/desktop.png", kind: "asset", contents: bytes },
		]),
	);
	const zipped = await archiveArtifacts(restored);
	expect(unzipSync(artifactBytes(zipped))["review/desktop.png"]).toEqual(
		new Uint8Array(bytes),
	);
	const directory = await mkdtemp(join(tmpdir(), "restored-artifacts-"));
	try {
		await writeArtifacts(directory, restored);
		expect(await readFile(join(directory, "review/desktop.png"))).toEqual(
			bytes,
		);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});
it("rejects malformed persisted bytes before the archive library traverses them", () => {
	const restored: Artifact = JSON.parse(
		'{"name":"x.png","kind":"asset","contents":{"type":"Buffer","data":[999]}}',
	);
	expect(() => artifactBytes(restored)).toThrow("有效字节");
});
