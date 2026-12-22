import { describe, expect, it } from "bun:test";
import { mimeOf } from "../src/utils/mime.ts";
import { redact } from "../src/utils/redact.ts";
import { createSerialQueue } from "../src/utils/serial.ts";

describe("MIME", () => {
	it("common artifact types are recognised", () => {
		expect(mimeOf("dist/index.html")).toContain("text/html");
		expect(mimeOf("a/b/app.css")).toContain("text/css");
		expect(mimeOf("logo.svg")).toBe("image/svg+xml");
		expect(mimeOf("font.woff2")).toBe("font/woff2");
		expect(mimeOf("noext")).toBe("application/octet-stream");
	});
});

describe("serial queue", () => {
	it("same key runs in order, different keys do not wait", async () => {
		const queue = createSerialQueue();
		const order: string[] = [];
		const first = queue.run("a", async () => {
			order.push("a1-start");
			await new Promise((resolve) => setTimeout(resolve, 20));
			order.push("a1-end");
		});
		const second = queue.run("a", async () => {
			order.push("a2");
		});
		const other = queue.run("b", async () => {
			order.push("b");
		});

		await Promise.all([first, second, other]);
		expect(order.indexOf("a2")).toBeGreaterThan(order.indexOf("a1-end"));
		expect(order).toContain("b");
	});

	it("a rejected holder does not block the next one", async () => {
		const queue = createSerialQueue();
		await expect(
			queue.run("a", async () => {
				throw new Error("boom");
			}),
		).rejects.toThrow("boom");
		expect(queue.busy("a")).toBe(false);
		await expect(queue.run("a", async () => "ok")).resolves.toBe("ok");
	});

	it("forgets a key as soon as its last holder settles", async () => {
		const queue = createSerialQueue();
		await queue.run("a", async () => undefined);
		expect(queue.busy("a")).toBe(false);
		expect(queue.size()).toBe(0);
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
