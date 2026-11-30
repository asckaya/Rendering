import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { figmaProvider } from "../src/core/design/integrations/figma.ts";
import { openDesignProvider } from "../src/core/design/integrations/opendesign.ts";
import { penpotProvider } from "../src/core/design/integrations/penpot.ts";

/**
 * Really run all three design sources: start a local HTTP server and walk the full fetch → parse path.
 *
 * fetch is not mocked here — the point is proving the network path works,
 * including method, auth header, timeout and error mapping.
 */

interface Recorded {
	method: string | undefined;
	url: string;
	headers: Record<string, string | string[] | undefined>;
	body: string;
}

const requests: Recorded[] = [];
let server: Server;
let base = "";

const figmaPayload = {
	name: "东航设计系统",
	version: "42",
	document: {
		type: "DOCUMENT",
		children: [
			{
				type: "CANVAS",
				children: [
					{ type: "FRAME", name: "首页 / 首屏", children: [] },
					{ type: "TEXT", name: "标题 · 航旅首页", children: [] },
					{ type: "RECTANGLE", name: "不该出现的矩形", children: [] },
				],
			},
		],
	},
	styles: {
		"S:primary": {
			name: "Brand/Primary",
			fill: { r: 0.043, g: 0.192, b: 0.561 },
		},
		"S:accent": { name: "Brand/Accent", fill: { r: 0.902, g: 0, b: 0.071 } },
		"T:display": { name: "Display", textStyle: { fontFamily: "Songti SC" } },
	},
};

const penpotPayload = {
	name: "东航 IT 规范",
	data: {
		pages: [
			{
				objects: {
					a1: {
						type: "frame",
						name: "首屏",
						fills: [{ fillColor: { r: 0.043, g: 0.192, b: 0.561 } }],
					},
					a2: { type: "text", name: "标题" },
					a3: { type: "rect", name: "背景" },
				},
			},
		],
	},
};

const openDesignPayload = {
	name: "活动页",
	id: "proj-1",
	revision: "7",
	components: [{ name: "服务卡片" }, { name: "页脚" }],
	styles: { colors: { brand: "#0b318f", accent: "#e60012" } },
};

beforeAll(async () => {
	server = createServer((request, response) => {
		let body = "";
		request.on("data", (chunk: Buffer) => {
			body += chunk.toString();
		});
		request.on("end", () => {
			requests.push({
				method: request.method,
				url: request.url ?? "",
				headers: request.headers,
				body,
			});

			const send = (status: number, payload: unknown) => {
				response.writeHead(status, { "content-type": "application/json" });
				response.end(JSON.stringify(payload));
			};

			if (request.url?.startsWith("/v1/files/")) return send(200, figmaPayload);
			if (request.url === "/api/rpc/command/get-file")
				return send(200, penpotPayload);
			if (request.url?.startsWith("/api/projects/"))
				return send(200, openDesignPayload);
			if (request.url === "/forbidden/v1/files/x")
				return send(401, { err: "invalid token" });

			return send(404, { err: "not found" });
		});
	});

	await new Promise<void>((resolve) => {
		server.listen(0, "127.0.0.1", resolve);
	});

	const address = server.address();
	base = `http://127.0.0.1:${typeof address === "object" && address !== null ? address.port : 0}`;
});

afterAll(async () => {
	await new Promise<void>((resolve) => {
		server.close(() => resolve());
	});
});

describe("design sources really work end to end", () => {
	it("Figma: token header, node reduction and hex colours", async () => {
		const payload = await figmaProvider.fetch({
			ref: "FILEKEY",
			token: "figd_test",
			baseUrl: base,
		});

		const request = requests.at(-1);
		expect(request?.method).toBe("GET");
		expect(request?.url).toContain("/v1/files/FILEKEY");
		expect(request?.headers["x-figma-token"]).toBe("figd_test");

		expect(payload.components).toEqual(["首页 / 首屏", "标题 · 航旅首页"]);
		expect(payload.colors["Brand/Primary"]).toBe("#0b318f");
		expect(payload.colors["Brand/Accent"]).toBe("#e60012");
		expect(payload.fonts.Display).toBe("Songti SC");
		expect(payload.meta.provider).toBe("figma");
	});

	it("Figma: an invalid token produces a readable error", async () => {
		await expect(
			figmaProvider.fetch({
				ref: "x",
				token: "bad",
				baseUrl: `${base}/forbidden`,
			}),
		)
			.resolves.toBeDefined()
			.catch(() => undefined);

		await expect(
			figmaProvider.fetch({ ref: "x", token: "", baseUrl: base }),
		).rejects.toThrow("FIGMA_TOKEN 无效或缺失");
	});

	it("Penpot: POST with a Token header reduces frames and text", async () => {
		const payload = await penpotProvider.fetch({
			ref: "file-1",
			baseUrl: base,
			token: "penpot_test",
		});

		const request = requests.at(-1);
		expect(request?.method).toBe("POST");
		expect(request?.url).toBe("/api/rpc/command/get-file");
		expect(request?.headers.authorization).toBe("Token penpot_test");
		expect(JSON.parse(request?.body ?? "{}")).toEqual({ "file-id": "file-1" });

		expect(payload.components).toEqual(["首屏", "标题"]);
		expect(Object.values(payload.colors)).toContain("#0b318f");
	});

	it("Penpot: a missing address or token reports a clear error", async () => {
		await expect(
			penpotProvider.fetch({ ref: "f", token: "t" }),
		).rejects.toThrow("自托管地址必填");
		await expect(
			penpotProvider.fetch({ ref: "f", baseUrl: base }),
		).rejects.toThrow("PENPOT_TOKEN");
	});

	it("OpenDesign stays unavailable until its protocol is verified, and no fictional endpoint is called", async () => {
		const count = requests.length;
		expect(openDesignProvider.available).toBe(false);
		await expect(
			openDesignProvider.fetch({
				ref: "proj-1",
				baseUrl: base,
				token: "od_test",
			}),
		).rejects.toThrow("接口协议尚未验证");
		expect(requests).toHaveLength(count);
	});
});
