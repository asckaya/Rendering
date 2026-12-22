import { describe, expect, it } from "bun:test";
import {
	figmaProvider,
	parseFigmaFile,
} from "../src/core/design/integrations/figma.ts";

/** The fixture matches Figma REST `/v1/files/{key}` responses, keeping only the fields we read. */
const FILE: unknown = {
	name: "航旅首页",
	version: "42",
	lastModified: "2024-05-01T10:00:00Z",
	document: {
		id: "0:0",
		type: "DOCUMENT",
		name: "Document",
		children: [
			{
				id: "1:1",
				type: "CANVAS",
				name: "Page 1",
				children: [
					{
						id: "1:2",
						type: "FRAME",
						name: "首页",
						children: [
							{ id: "1:3", type: "TEXT", name: "标题" },
							{ id: "1:4", type: "RECTANGLE", name: "背景" },
						],
					},
					{ id: "1:5", type: "FRAME", name: "首页" },
				],
			},
		],
	},
	styles: {
		"S:1": {
			key: "k1",
			name: "brand/primary",
			styleType: "FILL",
			fill: {
				r: 0.10196078431372549,
				g: 0.396078431372549,
				b: 0.8666666666666667,
			},
		},
		"S:2": {
			key: "k2",
			name: "ink/900",
			styleType: "FILL",
			fill: { r: 0, g: 0, b: 0 },
		},
		"S:3": {
			key: "k3",
			name: "heading/32",
			styleType: "TEXT",
			textStyle: { fontFamily: "Inter", fontSize: 32 },
		},
		"S:4": {
			key: "k4",
			name: "fill/white",
			styleType: "FILL",
			fill: { r: 1, g: 1, b: 1, a: 1 },
		},
	},
};

describe("figmaProvider", () => {
	it("declares an id, a title and a credential name", () => {
		expect(figmaProvider.id).toBe("figma");
		expect(figmaProvider.title).toBe("Figma");
		expect(figmaProvider.credentials).toEqual(["FIGMA_TOKEN"]);
	});

	it("a missing token fails with FIGMA_TOKEN before any request", async () => {
		await expect(figmaProvider.fetch({ ref: "abc123" })).rejects.toThrow(
			/FIGMA_TOKEN 无效或缺失/u,
		);
	});
});

describe("parseFigmaFile", () => {
	it("fill colours become #rrggbb", () => {
		const payload = parseFigmaFile(FILE);
		expect(payload.colors).toEqual({
			"brand/primary": "#1a65dd",
			"ink/900": "#000000",
			"fill/white": "#ffffff",
		});
	});

	it("text styles contribute fontFamily", () => {
		expect(parseFigmaFile(FILE).fonts).toEqual({ "heading/32": "Inter" });
	});

	it("frame and text names enter the component list; rectangles do not and duplicates collapse", () => {
		expect(parseFigmaFile(FILE).components).toEqual(["首页", "标题"]);
	});

	it("meta carries file information", () => {
		expect(parseFigmaFile(FILE).meta).toEqual({
			provider: "figma",
			name: "航旅首页",
			version: "42",
			lastModified: "2024-05-01T10:00:00Z",
		});
	});

	it("out-of-range rgb channels clamp to 0-1", () => {
		const payload = parseFigmaFile({
			styles: {
				"S:1": { name: "over", fill: { r: 1.4, g: -0.2, b: 0.5 } },
				"S:2": { name: "exact", fill: { r: 1, g: 0, b: 0.5 } },
			},
		});
		expect(payload.colors).toEqual({ over: "#ff0080", exact: "#ff0080" });
	});

	it("styles without a name fall back to the style id as key", () => {
		const payload = parseFigmaFile({
			styles: { "S:9": { fill: { r: 0, g: 0.5, b: 0 } } },
		});
		expect(payload.colors).toEqual({ "S:9": "#008000" });
	});

	it("styles missing fields are skipped and an empty file yields an empty payload", () => {
		const payload = parseFigmaFile({
			styles: {
				"S:1": { name: "no-fill", styleType: "FILL" },
				"S:2": { name: "bad-fill", fill: { r: 0, g: 0 } },
			},
		});
		expect(payload).toEqual({
			colors: {},
			fonts: {},
			components: [],
			meta: { provider: "figma" },
		});
		expect(parseFigmaFile({}).components).toEqual([]);
	});
});
