import { afterEach, describe, expect, it, vi } from "bun:test";
import {
	openDesignProvider,
	parseOpenDesign,
} from "../src/core/design/integrations/opendesign.ts";
import {
	parsePenpotFile,
	penpotProvider,
} from "../src/core/design/integrations/penpot.ts";

/** Real get-file shape: pages live under `data.pages` and objects is a uuid dictionary. */
const PENPOT_FILE = {
	id: "file-1",
	name: "航旅首页",
	data: {
		pages: [
			{
				id: "page-1",
				name: "Page 1",
				objects: {
					a: {
						type: "frame",
						name: "Hero",
						fills: [{ fillColor: { r: 1, g: 1, b: 1, a: 1 } }],
					},
					b: {
						type: "text",
						name: "Title",
						fills: [{ color: { r: 0, g: 0.192, b: 0.561 } }],
					},
					c: {
						type: "rect",
						name: "Backdrop",
						fills: [{ r: 0.043, g: 0.09, b: 0.56 }],
					},
					d: { type: "frame", name: "Hero" },
				},
			},
		],
	},
};

const OPENDESIGN_PROJECT = {
	id: "proj-1",
	name: "航旅首页",
	revision: 7,
	styles: {
		colors: { "brand-primary": "#0b318f" },
		fonts: { body: "PingFang SC" },
	},
	components: ["Button", { name: "Card" }],
	pages: [
		{
			objects: {
				a: { name: "Hero", fills: [{ color: { r: 1, g: 1, b: 1 } }] },
			},
		},
	],
};

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("Penpot", () => {
	it("frame and text names become components, other shapes do not", () => {
		expect(parsePenpotFile(PENPOT_FILE).components).toEqual(["Hero", "Title"]);
	});

	it("0-1 fill channels become #rrggbb, whether bare or wrapped in color / fillColor", () => {
		expect(parsePenpotFile(PENPOT_FILE).colors).toEqual({
			"hero-fill": "#ffffff",
			"title-fill": "#00318f",
			"backdrop-fill": "#0b178f",
		});
	});

	it("top-level pages and object arrays also parse, and meta carries file information", () => {
		const payload = parsePenpotFile({
			id: "file-2",
			name: "单页导出",
			pages: [{ objects: [{ type: "text", name: "Footer" }] }],
		});

		expect(payload.components).toEqual(["Footer"]);
		expect(payload.colors).toEqual({});
		expect(payload.meta).toEqual({
			name: "单页导出",
			id: "file-2",
			pages: "1",
		});
	});

	it("empty payloads and garbage input never throw, returning empty sets", () => {
		const empty = {
			colors: {},
			fonts: {},
			components: [],
			meta: { pages: "0" },
		};

		expect(parsePenpotFile(undefined)).toEqual(empty);
		expect(parsePenpotFile(null)).toEqual(empty);
		expect(parsePenpotFile("nope")).toEqual(empty);
	});

	it("fetch issues a get-file RPC with a Token header and file-id", async () => {
		const calls: { url: string; init: RequestInit | undefined }[] = [];
		vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
			calls.push({ url, init });
			return Promise.resolve(
				new Response(JSON.stringify(PENPOT_FILE), { status: 200 }),
			);
		});

		const payload = await penpotProvider.fetch({
			ref: "file-1",
			baseUrl: "https://penpot.example.com/",
			token: "tkn",
		});

		expect(calls).toHaveLength(1);
		const call = calls.at(0);
		expect(call?.url).toBe(
			"https://penpot.example.com/api/rpc/command/get-file",
		);
		expect(call?.init?.method).toBe("POST");
		expect(call?.init?.headers).toEqual({
			"content-type": "application/json",
			authorization: "Token tkn",
		});
		expect(call?.init?.body).toBe(JSON.stringify({ "file-id": "file-1" }));
		expect(payload.components).toEqual(["Hero", "Title"]);
	});

	it("a missing self-hosted address reports the address it needs", async () => {
		await expect(penpotProvider.fetch({ ref: "file-1" })).rejects.toThrow(
			"自托管地址必填（如 https://penpot.example.com）",
		);
	});
});

describe("OpenDesign", () => {
	it("styles, components and pages are all read from their standard positions", () => {
		const payload = parseOpenDesign(OPENDESIGN_PROJECT);

		expect(payload.colors).toEqual({
			"brand-primary": "#0b318f",
			"hero-fill": "#ffffff",
		});
		expect(payload.fonts).toEqual({ body: "PingFang SC" });
		expect(payload.components).toEqual(["Button", "Card", "Hero"]);
		expect(payload.meta).toEqual({
			name: "航旅首页",
			id: "proj-1",
			revision: "7",
		});
	});

	it("colors without components still parse, and non-string colour values are skipped", () => {
		const payload = parseOpenDesign({
			colors: { ink: "#15171b", gradient: { from: "#fff", to: "#000" } },
		});

		expect(payload.colors).toEqual({ ink: "#15171b" });
		expect(payload.components).toEqual([]);
		expect(payload.fonts).toEqual({});
		expect(payload.meta).toEqual({});
	});

	it("an array-shaped pages[].objects still falls back to shape names and fills", () => {
		const payload = parseOpenDesign({
			pages: [
				{
					objects: [
						{
							name: "PricingCard",
							fills: [{ fillColor: { r: 0.96, g: 0.97, b: 0.98 } }],
						},
					],
				},
			],
		});

		expect(payload.components).toEqual(["PricingCard"]);
		expect(payload.colors).toEqual({ "pricingcard-fill": "#f5f7fa" });
	});

	it("an unverified protocol sends no guessed HTTP request and never fakes a payload", async () => {
		const fetch = vi.fn();
		vi.stubGlobal("fetch", fetch);
		await expect(
			openDesignProvider.fetch({
				ref: "proj-1",
				baseUrl: "https://od.example.com",
				token: "tkn",
			}),
		).rejects.toThrow("接口协议尚未验证");
		expect(fetch).not.toHaveBeenCalled();
		expect(openDesignProvider.available).toBe(false);
		expect(openDesignProvider.unavailableReason).toContain("暂不可用");
	});

	it("an empty configuration reports the provider as unwired, because catalog presence is not a connection", async () => {
		await expect(openDesignProvider.fetch({ ref: "proj-1" })).rejects.toThrow(
			"接口协议尚未验证",
		);

		expect([
			[penpotProvider.id, penpotProvider.title, penpotProvider.credentials[0]],
			[
				openDesignProvider.id,
				openDesignProvider.title,
				openDesignProvider.credentials[0],
			],
		]).toEqual([
			["penpot", "Penpot（开源自托管）", "PENPOT_TOKEN"],
			["opendesign", "OpenDesign", "OPENDESIGN_TOKEN"],
		]);
	});
});
