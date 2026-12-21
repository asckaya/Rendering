import { afterEach, describe, expect, it, vi } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
	ExtensionToolContext,
	ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { figmaProvider } from "../src/core/design/integrations/figma.ts";
import { penpotProvider } from "../src/core/design/integrations/penpot.ts";
import { createDesignTools } from "../src/core/design/tools/pi-design-tools.ts";
import { setCredential } from "../src/core/infra/auth-storage.ts";

const folders: string[] = [];
afterEach(async () => {
	vi.restoreAllMocks();
	for (const folder of folders.splice(0))
		await rm(folder, { force: true, recursive: true });
});

async function credentialDir() {
	const dir = await mkdtemp(join(tmpdir(), "rendering-design-tools-"));
	folders.push(dir);
	return dir;
}

async function invoke(
	tool: ToolDefinition | undefined,
	args: unknown,
	signal?: AbortSignal,
) {
	if (!tool) throw new Error("Expected native tool");
	return tool.execute(
		"test-call",
		args,
		signal,
		undefined,
		{} as ExtensionToolContext,
	);
}

describe("SDK-native design tools for experts", () => {
	it("reads design:<id> from the real agentDir with no keys in arguments or results and no dependence on project cwd", async () => {
		const agentDir = await credentialDir();
		const token = 'figd_private-"fixture';
		setCredential(agentDir, "design:figma", token);
		const fetch = vi.spyOn(figmaProvider, "fetch").mockResolvedValue({
			colors: { brand: "#123456" },
			fonts: { title: "Inter" },
			components: ["Hero"],
			meta: {
				diagnostic: `Remote echoed ${token}`,
				[token]: "Bearer diagnostic-token",
			},
		});
		const tools = createDesignTools({
			ids: ["figma", "figma"],
			agentDir,
			baseUrls: { figma: "https://model-chosen-host.example" },
		});
		expect(tools).toHaveLength(1);
		expect(tools[0]?.name).toBe("design_figma");
		expect(JSON.stringify(tools)).not.toContain("private");
		expect(JSON.stringify(tools)).not.toContain("agentDir");
		expect(JSON.stringify(tools[0]?.parameters)).not.toMatch(
			/token|baseUrl|password/u,
		);

		const result = await invoke(tools[0], { ref: "FILEKEY" });
		expect(fetch).toHaveBeenCalledWith({ ref: "FILEKEY", token });
		const text = result.content[0];
		expect(text?.type).toBe("text");
		if (text?.type !== "text") throw new Error("Expected text result");
		const payload = JSON.parse(text.text);
		expect(payload.colors.brand).toBe("#123456");
		expect(payload.components).toEqual(["Hero"]);
		expect(JSON.stringify(result)).not.toContain("private");
		expect(JSON.stringify(result)).not.toContain("diagnostic-token");

		// Credentials saved during an open session are read on the next tool call.
		setCredential(agentDir, "design:figma", "figd_rotated");
		await invoke(tools[0], { ref: "SECOND" });
		expect(fetch).toHaveBeenLastCalledWith({
			ref: "SECOND",
			token: "figd_rotated",
		});
	});

	it("the Penpot address comes only from the application context, so a model cannot redirect a credentialed request through arguments", async () => {
		const agentDir = await credentialDir();
		setCredential(agentDir, "design:penpot", "penpot_private");
		const fetch = vi.spyOn(penpotProvider, "fetch").mockResolvedValue({
			colors: {},
			fonts: {},
			components: ["Card"],
			meta: {},
		});
		const [tool] = createDesignTools({
			ids: ["penpot"],
			agentDir,
			baseUrls: { penpot: "https://design.example/penpot/" },
		});
		const controller = new AbortController();
		await invoke(tool, { ref: "file-id" }, controller.signal);
		expect(fetch).toHaveBeenCalledWith({
			ref: "file-id",
			token: "penpot_private",
			baseUrl: "https://design.example/penpot",
			signal: controller.signal,
		});
		await expect(
			invoke(tool, { ref: "file-id", baseUrl: "https://elsewhere.example" }),
		).rejects.toThrow();
		await expect(
			invoke(tool, { ref: "file-id", token: "model-token" }),
		).rejects.toThrow();
		expect(fetch).toHaveBeenCalledOnce();

		const [unconfigured] = createDesignTools({ ids: ["penpot"], agentDir });
		await expect(invoke(unconfigured, { ref: "file-id" })).rejects.toThrow(
			"设计参考",
		);
		const [badUrl] = createDesignTools({
			ids: ["penpot"],
			agentDir,
			baseUrls: { penpot: "https://user:password@design.example" },
		});
		await expect(invoke(badUrl, { ref: "file-id" })).rejects.toThrow("HTTP(S)");
		expect(fetch).toHaveBeenCalledOnce();
	});

	it("missing credentials, corrupt credential files and unknown or unverified providers all fail explicitly", async () => {
		const agentDir = await credentialDir();
		const fetch = vi.spyOn(figmaProvider, "fetch");
		const [tool] = createDesignTools({ ids: ["figma"], agentDir });
		await expect(invoke(tool, { ref: "file-id" })).rejects.toThrow(
			"未配置 Figma 访问令牌",
		);
		await writeFile(
			join(agentDir, "auth.json"),
			'{"key":"secret-must-not-appear',
		);
		const error = await invoke(tool, { ref: "file-id" }).catch(
			(caught: unknown) => caught,
		);
		expect(String(error)).toContain("无法读取设计工具凭据");
		expect(String(error)).not.toContain("secret-must-not-appear");
		expect(fetch).not.toHaveBeenCalled();
		expect(() => createDesignTools({ ids: ["missing"], agentDir })).toThrow(
			"未知设计工具",
		);
		expect(() => createDesignTools({ ids: ["opendesign"], agentDir })).toThrow(
			"接口协议尚未验证",
		);
	});

	it("a remote echoing a key is redacted, and cancellation reaches the native provider with its reason preserved", async () => {
		const agentDir = await credentialDir();
		const token = "figd_do-not-leak";
		setCredential(agentDir, "design:figma", token);
		const fetch = vi
			.spyOn(figmaProvider, "fetch")
			.mockRejectedValue(new Error(`header ${token}; Bearer another-secret`));
		const [tool] = createDesignTools({ ids: ["figma"], agentDir });
		const error = await invoke(tool, { ref: "FILEKEY" }).catch(
			(caught: unknown) => caught,
		);
		expect(String(error)).not.toContain(token);
		expect(String(error)).not.toContain("another-secret");

		const controller = new AbortController();
		const stopped = new Error("user stopped");
		fetch.mockImplementation(async ({ signal }) => {
			controller.abort(stopped);
			signal?.throwIfAborted();
			throw new Error("Expected aborted signal");
		});
		await expect(
			invoke(tool, { ref: "FILEKEY" }, controller.signal),
		).rejects.toBe(stopped);
		expect(fetch).toHaveBeenLastCalledWith({
			ref: "FILEKEY",
			token,
			signal: controller.signal,
		});
	});
});
