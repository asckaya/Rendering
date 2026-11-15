import { describe, expect, it } from "vitest";
import { mimeOf } from "../src/utils/mime.ts";
import { redact } from "../src/utils/redact.ts";

describe("MIME", () => {
	it("common artifact types are recognised", () => {
		expect(mimeOf("dist/index.html")).toContain("text/html");
		expect(mimeOf("a/b/app.css")).toContain("text/css");
		expect(mimeOf("logo.svg")).toBe("image/svg+xml");
		expect(mimeOf("font.woff2")).toBe("font/woff2");
		expect(mimeOf("noext")).toBe("application/octet-stream");
	});
});

describe("redaction", () => {
	it("masks the token without destroying the rest", () => {
		expect(redact("GET https://x?token=abc123 失败")).toBe(
			"GET https://x?token=*** 失败",
		);
		expect(redact("authorization: Bearer sk-llm-999")).toBe(
			"authorization: Bearer ***",
		);
		expect(redact("X-Figma-Token: figd_secret")).toContain("***");
	});

	it("ordinary text passes through unchanged", () => {
		expect(redact("页面结构完整")).toBe("页面结构完整");
	});
});
