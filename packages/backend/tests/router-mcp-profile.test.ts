import { afterEach, describe, expect, it } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	McpConfigError,
	selectMcpServers,
} from "../src/core/agents/mcp-servers.ts";
import {
	assertExpertId,
	loadExpertProfiles,
	readExpertProfile,
	removeExpertProfile,
	writeExpertProfile,
} from "../src/core/config/expert-profile.ts";
import { parseRoute } from "../src/workflows/page/prompts.ts";

const folders: string[] = [];
afterEach(async () => {
	for (const folder of folders.splice(0))
		await rm(folder, { recursive: true, force: true });
});

async function temporary() {
	const dir = await mkdtemp(join(tmpdir(), "rendering-core-"));
	folders.push(dir);
	return dir;
}

describe("router plan", () => {
	it("takes exactly the stages the request needs", () => {
		expect(
			parseRoute(
				'{"kind":"page","mode":"create","stages":["ui","implement"],"reason":"结构已定"}',
			),
		).toEqual({
			kind: "page",
			mode: "create",
			stages: ["ui", "implement"],
			reason: "结构已定",
			skills: {},
		});
		expect(
			parseRoute(
				'{"kind":"review","mode":"inspect","stages":["review","critique"],"reason":"检查"}',
			).stages,
		).toEqual(["review", "critique"]);
	});

	it.each([
		"我觉得应该直接写",
		'{"kind":"page","mode":"create","stages":[],"reason":"x"}',
		'{"kind":"page","mode":"create","stages":["nope"],"reason":"x"}',
		'{"kind":"page","stages":["implement"],"reason":"x"}',
		'{"kind":"nonsense","mode":"create","stages":["ux"],"reason":"x"}',
		'{"kind":"review","mode":"modify","stages":["implement"],"reason":"x"}',
	])("rejects an invalid plan before granting any work: %s", (text) => {
		expect(() => parseRoute(text)).toThrow(/任务路由/);
	});
});
describe("expert profiles", () => {
	it("round-trips the role contract and drops it on request", async () => {
		const root = await temporary();

		await writeExpertProfile(root, "ux", "# UX\n负责结构。");
		expect(await readExpertProfile(root, "ux")).toBe("# UX\n负责结构。");
		expect((await loadExpertProfiles(root)).get("ux")).toContain("负责结构");
		expect(await removeExpertProfile(root, "ux")).toBe(true);
		expect(await readExpertProfile(root, "ux")).toBe("");
	});

	it("rejects ids that could escape the directory and empty text", async () => {
		const root = await temporary();

		expect(() => assertExpertId("../etc")).toThrow();
		await expect(writeExpertProfile(root, "ux", "   ")).rejects.toThrow(
			"不能为空",
		);
	});
});

describe("mcp server selection", () => {
	it("keeps only the granted servers and declares their tools directly", async () => {
		const agentDir = await temporary();
		await writeFile(
			join(agentDir, "mcp.json"),
			JSON.stringify({
				mcpServers: {
					mastergo: { url: "https://example.test/mcp" },
					other: { command: "npx", args: ["other"] },
				},
			}),
		);

		const loaded = await selectMcpServers(agentDir, ["mastergo"]);

		expect(loaded.servers.map((server) => server.name)).toEqual(["mastergo"]);
		expect(loaded.servers[0]?.config.exposure).toBe("direct");
		expect(loaded.servers[0]?.source).toBe(join(agentDir, "mcp.json"));
	});

	it("names the missing file instead of quietly running without tools", async () => {
		const agentDir = await temporary();

		await expect(selectMcpServers(agentDir, ["mastergo"])).rejects.toThrow(
			McpConfigError,
		);
	});

	it("rejects a server that is not configured", async () => {
		const agentDir = await temporary();
		await writeFile(
			join(agentDir, "mcp.json"),
			JSON.stringify({ mcpServers: {} }),
		);

		await expect(selectMcpServers(agentDir, ["figma"])).rejects.toThrow(
			"figma",
		);
	});
});
