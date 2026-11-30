import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type {
	AgentEvent,
	AgentRequest,
	AgentRuntime,
} from "../src/core/agents/agent-runtime.ts";
import { DEFAULT_EXPERTS } from "../src/core/config/expert-config.ts";
import { PRODUCT_DIRS } from "../src/core/config/product-dirs.ts";
import { runWorkflow } from "../src/core/run/workflow.ts";
import { loadSkills } from "../src/core/skills/skill-registry.ts";
import { pageWorkflow } from "../src/workflows/page/index.ts";
import { workspaceRoot } from "../src/workspace-root.ts";

/**
 * Design sources are really wired.
 *
 * A local HTTP server imitates the Figma REST API so the workflow walks
 * configuration → provider → design source, and confirms:
 * 1. a design source stops experts being asked to design;
 * 2. the token is added to request headers by the provider;
 * 3. returned colours become tokens.
 */
const ROOT = workspaceRoot();

function countingRuntime(): { runtime: AgentRuntime; calls: string[] } {
	const calls: string[] = [];
	const runtime: AgentRuntime = {
		id: "counting",
		async *run(request: AgentRequest): AsyncIterable<AgentEvent> {
			calls.push(request.role);
			// consume only accumulates deltas, so the fake emits them like the real adapter
			const text =
				request.role === "page-designer"
					? '<section class="hero"><h1>来自假模型</h1><p>中国东方航空让旅程更从容，380 条航线覆盖 18 个国家和地区，会员可在线值机、选座与升舱，客服电话 95530 全天在线。</p><p>热门航线有上海到北京每天 32 班，飞行 2 小时 15 分；上海到香港每天 18 班；昆明到上海每天 12 班。行李直挂、机上网络与贵宾休息室可以随票预订，会员积分可以兑换升舱券，改签与退票规则以购票时的舱位条款为准。p><article>上海到北京每天 32 班，飞行 2 小时 15 分。</article></section>'
					: "# 来自假模型\n\n设计说明";
			yield { type: "delta", text };
			yield { type: "end", text };
		},
	};
	return { runtime, calls };
}

describe("design source wiring", () => {
	it("Figma configuration applies and design experts are no longer called", async () => {
		let seenHeader: string | undefined;
		const server: Server = createServer((request, response) => {
			seenHeader = request.headers["x-figma-token"] as string | undefined;
			response.writeHead(200, { "content-type": "application/json" });
			response.end(
				JSON.stringify({
					name: "甲方设计系统",
					document: {
						type: "DOCUMENT",
						children: [
							{
								type: "CANVAS",
								children: [
									{ type: "FRAME", name: "首页 / 首屏", children: [] },
								],
							},
						],
					},
					styles: {
						"S:primary": {
							name: "Brand/Primary",
							fill: { r: 0.043, g: 0.192, b: 0.561 },
						},
					},
				}),
			);
		});

		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		const address = server.address();
		const baseUrl = `http://127.0.0.1:${typeof address === "object" && address !== null ? address.port : 0}`;

		try {
			const skills = await loadSkills(join(ROOT, PRODUCT_DIRS.builtinSkills));
			const { runtime, calls } = countingRuntime();

			const result = await runWorkflow(
				pageWorkflow({
					experts: DEFAULT_EXPERTS,
					skills,
					designProvider: {
						id: "figma",
						ref: "FILEKEY",
						baseUrl,
						token: "figd_local",
					},
				}),
				{ input: "做一个首页", runtime, rules: [] },
			);

			// The design source comes from Figma: design experts sit out and the token reaches the headers
			expect(calls).not.toContain("layout");
			expect(calls).not.toContain("components");
			expect(seenHeader).toBe("figd_local");

			const design = result.state.design;
			expect(design?.components.map((item) => item.name)).toContain(
				"首页 / 首屏",
			);
			expect(Object.values(design?.tokens ?? {})).toContain("#0b318f");
			expect(design?.notes.join("")).toContain("Figma");
		} finally {
			await new Promise<void>((resolve) => server.close(() => resolve()));
		}
	});
});
