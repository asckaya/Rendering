import { afterEach, describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../src/config.ts";
import { materializeModels } from "../src/core/agents/model-registry.ts";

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

	it("materializes an undeclared model as text-only", async () => {
		const dir = await root();
		materializeModels(
			[
				{
					alias: "text",
					provider: "test",
					baseUrl: "http://localhost",
					api: "openai-completions",
					modelId: "text",
				},
			],
			dir,
		);
		const registry = JSON.parse(
			await readFile(join(dir, "models.json"), "utf8"),
		);
		expect(registry.providers.test.models[0].input).toEqual(["text"]);
	});

	it("forwards a thinking-level map so OpenAI-compatible providers can disable thinking", async () => {
		const dir = await root();
		materializeModels(
			[
				{
					alias: "qwen",
					provider: "dashscope",
					baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
					api: "openai-completions",
					modelId: "qwen3.8-27b",
					reasoning: true,
					thinkingLevelMap: { off: "none" },
				},
			],
			dir,
		);
		const registry = JSON.parse(
			await readFile(join(dir, "models.json"), "utf8"),
		);
		expect(registry.providers.dashscope.models[0].thinkingLevelMap).toEqual({
			off: "none",
		});
	});

	it("keeps the design-provider token when settings save the same provider", async () => {
		const dir = await root();
		await writeFile(
			join(dir, "rendering.config.ts"),
			`export default ${JSON.stringify({
				designProvider: { id: "figma", ref: "file", token: "secret" },
			})};\n`,
		);
		await mkdir(join(dir, ".rendering"), { recursive: true });
		await writeFile(
			join(dir, ".rendering/settings.json"),
			JSON.stringify({ designProvider: { id: "figma", ref: "file" } }),
		);
		const config = await loadConfig({ cwd: dir, root: dir });
		expect(config.designProvider?.token).toBe("secret");
	});
});
