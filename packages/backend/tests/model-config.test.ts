import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.ts";

const dirs: string[] = [];

afterEach(async () => {
	for (const dir of dirs.splice(0))
		await rm(dir, { recursive: true, force: true });
});

async function root(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "rendering-models-"));
	dirs.push(dir);
	return dir;
}

describe("model configuration", () => {
	it("does not invent a model registry when the configuration omits one", async () => {
		const dir = await root();
		const config = await loadConfig({
			cwd: dir,
			root: dir,
			values: { experts: [] },
		});
		expect(config.models).toBeUndefined();
	});
});
