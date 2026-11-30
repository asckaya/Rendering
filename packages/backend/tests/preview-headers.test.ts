import { describe, expect, it } from "vitest";
import {
	previewHeaders,
	previewIsImmutable,
} from "../src/services/artifact-service.ts";

/**
 * Preview responses are served from a per-project host, so they are same-origin with the app.
 * The header must carry the allowlisted app origin, never a wildcard: a page on any site would
 * otherwise be able to read another user's delivered page.
 */
describe("previewHeaders", () => {
	it("answers CORS with the allowlisted origin instead of a wildcard", () => {
		const headers = previewHeaders(
			"page.html",
			"http://127.0.0.1:5173",
			false,
			"http://127.0.0.1:5173",
		);

		expect(headers["access-control-allow-origin"]).toBe(
			"http://127.0.0.1:5173",
		);
		expect(headers["content-type"]).toBe("text/html; charset=utf-8");
		expect(headers["x-content-type-options"]).toBe("nosniff");
		expect(headers["content-security-policy"]).toContain("default-src 'none'");
	});

	it("caches immutable assets but never the mutable entry", () => {
		const mutable = previewHeaders("page.html", "http://x", false, "http://x");
		const asset = previewHeaders("logo.svg", "http://x", true, "http://x");

		expect(mutable["cache-control"]).toBe("no-store");
		expect(asset["cache-control"]).toContain("immutable");
	});

	it("never lets a snapshot make the entry document immutable", () => {
		expect(previewIsImmutable("page.html", true)).toBe(false);
		expect(previewIsImmutable("logo.svg", true)).toBe(true);
		expect(previewIsImmutable("editor.js", false)).toBe(false);
	});
});
