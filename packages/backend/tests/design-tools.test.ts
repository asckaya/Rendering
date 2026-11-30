import { createServer } from "node:http";
import { describe, expect, it } from "vitest";
import {
	DESIGN_TOOLS,
	describeTools,
	runTool,
} from "../src/core/design/tools/design-tools.ts";

describe("design tools for experts", () => {
	it("the tool catalog matches the three design sources", () => {
		expect(DESIGN_TOOLS.map((tool) => tool.id)).toEqual([
			"figma",
			"penpot",
			"opendesign",
		]);
		expect(
			DESIGN_TOOLS.every((tool) => tool.command.includes("tools.ts")),
		).toBe(true);
	});

	it("the prompt lists only the tools this role owns", () => {
		const text = describeTools(["figma"]);
		expect(text).toContain("Figma");
		expect(text).toContain("design_figma");
		expect(text).not.toContain("bash");
		expect(text).not.toContain("tools.ts");
		expect(text).not.toContain("令牌已在");
		expect(text).not.toContain("Penpot");
		expect(describeTools([])).toBe("");
	});

	it("a missing token fails explicitly rather than returning nothing", async () => {
		const code = await runTool(["figma", "--ref", "abc"]);
		expect(code).toBe(3);
	});

	it("returns normalised JSON when it can reach the source", async () => {
		const server = createServer((_request, response) => {
			response.writeHead(200, { "content-type": "application/json" });
			response.end(
				JSON.stringify({
					document: {
						children: [{ children: [{ type: "FRAME", name: "首屏" }] }],
					},
					styles: { a: { name: "Brand/Primary", fill: { r: 1, g: 0, b: 0 } } },
				}),
			);
		});
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		const address = server.address();
		const base = `http://127.0.0.1:${typeof address === "object" && address !== null ? address.port : 0}`;

		process.env.FIGMA_TOKEN = "figd_test";
		try {
			const code = await runTool(["figma", "--ref", "KEY", "--base", base]);
			expect(code).toBe(0);
		} finally {
			delete process.env.FIGMA_TOKEN;
			await new Promise<void>((resolve) => server.close(() => resolve()));
		}
	});
});
