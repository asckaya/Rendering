import { describe, expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	createAgentSession,
	DefaultResourceLoader,
	ModelRuntime,
	SessionManager,
} from "@earendil-works/pi-coding-agent";
import { createDesignTools } from "../src/core/design/tools/pi-design-tools.ts";

describe("the real customTools registration protocol of the installed SDK", () => {
	it("native design tools are active for both default and explicit tool selection without calling a model", async () => {
		const dir = await mkdtemp(join(tmpdir(), "rendering-sdk-tools-"));
		try {
			const loader = new DefaultResourceLoader({
				cwd: dir,
				agentDir: dir,
				noSkills: true,
				noExtensions: true,
				noContextFiles: true,
				disabledBuiltinExtensions: ["mcp"],
			});
			await loader.reload();
			const modelRuntime = await ModelRuntime.create({
				authPath: join(dir, "auth.json"),
				modelsPath: join(dir, "models.json"),
			});
			for (const tools of [undefined, ["read", "design_figma"]]) {
				const { session } = await createAgentSession({
					cwd: dir,
					agentDir: dir,
					modelRuntime,
					resourceLoader: loader,
					sessionManager: SessionManager.inMemory(dir),
					customTools: createDesignTools({ ids: ["figma"], agentDir: dir }),
					...(tools === undefined ? {} : { tools }),
					excludeTools: ["mcp__*"],
				});
				try {
					expect(session.getActiveToolNames()).toContain("design_figma");
					expect(session.getActiveToolNames()).not.toContain("design_penpot");
				} finally {
					session.dispose();
				}
			}
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});
});
