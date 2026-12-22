import { describe, expect, it } from "bun:test";
import { annotateJsxSource } from "../src/core/design/ui-anchor-source.ts";
import { collectAnchors } from "../src/core/design/ui-map.ts";

describe("annotateJsxSource", () => {
	it("does not end a tag at a greater-than sign inside text or attributes", () => {
		const source =
			'<main aria-label="a > b"><section title={flag ? ">" : "<"}>{`<div>`}</section></main>';
		const output = annotateJsxSource(source, "ContentSections.jsx");

		expect(collectAnchors(output).map((anchor) => anchor.id)).toEqual([
			"content-sections-a-b",
			"content-sections-section",
		]);
	});

	it("adds anchors to semantic JSX and preserves existing ones", () => {
		const source = `<main><section className="deals"><h2>特价</h2></section><section data-ui-id="hotel"><h2>酒店</h2></section></main>`;
		const output = annotateJsxSource(source, "ContentSections.jsx");

		expect(collectAnchors(output).map((anchor) => anchor.id)).toEqual([
			"content-sections-main",
			"content-sections-deals",
			"hotel",
		]);
	});
});
