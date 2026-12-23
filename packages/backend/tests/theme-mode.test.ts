import { describe, expect, it } from "bun:test";
import { resolveTheme } from "../src/core/design/design-tokens.ts";
import { applyThemeMode } from "../src/workflows/page/compose.ts";
import { deliveryRules } from "../src/workflows/page/design-source.ts";

describe("theme mode", () => {
	it("pins light and dark documents without changing page markup", () => {
		expect(
			applyThemeMode(
				'<!doctype html><html lang="zh-CN"><body>x</body></html>',
				"light",
			),
		).toBe(
			'<!doctype html><html data-theme="light" lang="zh-CN"><body>x</body></html>',
		);
		expect(
			applyThemeMode(
				"<html data-theme='dark' lang='zh'><body>data-theme=\"x\"</body></html>",
				"light",
			),
		).toBe(
			'<html data-theme="light" lang=\'zh\'><body>data-theme="x"</body></html>',
		);
	});
	it("leaves auto and incomplete documents alone", () => {
		const auto = '<html lang="zh-CN"><body>auto</body></html>';
		expect(applyThemeMode(auto, "auto")).toBe(auto);
		expect(applyThemeMode("<body>no html</body>", "light")).toBe(
			"<body>no html</body>",
		);
	});
	it("tells every stage to keep the configured appearance", () => {
		const tokens = resolveTheme("brand-blue").tokens;
		expect(
			deliveryRules({ id: "static-html" }, tokens, [], "light").join("\n"),
		).toContain('固定 data-theme="light"');
		expect(
			deliveryRules({ id: "static-html" }, tokens, [], "dark").join("\n"),
		).toContain('固定 data-theme="dark"');
		expect(
			deliveryRules({ id: "static-html" }, tokens, [], "auto").join("\n"),
		).toContain("prefers-color-scheme");
	});
});
