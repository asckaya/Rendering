import { describe, expect, it } from "bun:test";
import { injectAnchorRuntime } from "../src/core/design/ui-anchor-runtime.ts";

describe("injectAnchorRuntime", () => {
	it("adds the instance-suffixing runtime once", () => {
		const html = "<!doctype html><html><body><main></main></body></html>";
		const output = injectAnchorRuntime(html);

		expect(output).toContain("data-ui-anchor-runtime");
		expect(output).toContain("MutationObserver");
		expect(output).toContain("queueMicrotask");
		expect(output.indexOf("</body>")).toBeGreaterThan(
			output.indexOf("data-ui-anchor-runtime"),
		);
		expect(injectAnchorRuntime(output)).toBe(output);
	});

	it("still injects when a fragment has no body", () => {
		expect(injectAnchorRuntime("<main></main>")).toContain(
			"data-ui-anchor-runtime",
		);
	});
});
