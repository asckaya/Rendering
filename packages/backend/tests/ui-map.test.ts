import { describe, expect, it } from "bun:test";
import { anchorChecks, collectAnchors } from "../src/core/design/ui-map.ts";

describe("page anchors", () => {
	it("extracts every data-ui-id", () => {
		const html = `
      <header data-ui-id="hero"><h1>x</h1></header>
      <section data-ui-id="feature-cards">
        <div data-ui-id="feature-card-a11y"></div>
        <div data-ui-id="feature-card-speed"></div>
      </section>`;
		expect(collectAnchors(html).map((anchor) => anchor.id)).toEqual([
			"hero",
			"feature-cards",
			"feature-card-a11y",
			"feature-card-speed",
		]);
	});

	it("no anchors produces a warning, not a failure", () => {
		const findings = anchorChecks("<main><h1>x</h1></main>");
		expect(findings[0]?.level).toBe("warn");
		expect(findings[0]?.message).toContain("data-ui-id");
	});

	it("duplicate anchors fail, because feedback would point at the wrong region", () => {
		const html =
			'<section data-ui-id="card"></section><section data-ui-id="card"></section>';
		const findings = anchorChecks(html);
		expect(
			findings.some((f) => f.check === "锚点唯一" && f.level === "fail"),
		).toBe(true);
	});

	it("runtime-built ids are reported but not judged", () => {
		const html = `<section data-ui-id="' + flight.code + '"></section>
			<section data-ui-id="hero"></section>`;
		const findings = anchorChecks(html);
		expect(findings.some((f) => f.check === "锚点命名")).toBe(false);
		expect(findings.some((f) => f.check === "锚点唯一")).toBe(false);
		expect(findings[0]?.evidence).toContain("运行期生成");
	});

	it("non kebab-case ids only warn", () => {
		const findings = anchorChecks(
			'<section data-ui-id="Hero_Section"></section>',
		);
		expect(
			findings.some((f) => f.check === "锚点命名" && f.level === "warn"),
		).toBe(true);
	});
});
