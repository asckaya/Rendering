import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
	McpConfigError,
	selectMcpServers,
} from "../src/core/agents/mcp-servers";
import {
	assertExpertId,
	loadExpertProfiles,
	readExpertProfile,
	removeExpertProfile,
	writeExpertProfile,
} from "../src/core/config/expert-profile";
import { parseRoute } from "../src/workflows/page/prompts";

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
				'{"kind":"page","stages":["ui","implement"],"reason":"结构已定"}',
			),
		).toEqual({
			kind: "page",
			stages: ["ui", "implement"],
			reason: "结构已定",
			concepts: [],
			skills: {},
		});
		expect(
			parseRoute('{"kind":"review","stages":["review","critique"]}').stages,
		).toEqual(["review", "critique"]);
	});

	it("runs every stage when the reply cannot be read", () => {
		for (const text of [
			"我觉得应该直接写",
			'{"stages":[]}',
			'{"stages":["nope"]}',
		]) {
			const plan = parseRoute(text);
			expect(plan.stages).toContain("ux");
			expect(plan.stages).toContain("implement");
		}
		expect(parseRoute("我觉得应该直接写").reason).toContain("无法解析");
	});

	it("ignores unknown kinds instead of failing the run", () => {
		expect(parseRoute('{"kind":"nonsense","stages":["ux"]}').kind).toBe("page");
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
