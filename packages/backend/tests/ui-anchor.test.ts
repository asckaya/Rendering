import { describe, expect, it } from "bun:test";
import { annotateHtmlAnchors } from "../src/core/design/ui-anchor.ts";
import { collectAnchors } from "../src/core/design/ui-map.ts";

describe("annotateHtmlAnchors", () => {
	it("preserves formatted source outside the injected attribute across repeated deliveries", () => {
		const html =
			"<!doctype html>\r\n<html>\r\n  <body>\r\n    <main id='page'>A &#38; B</main>\r\n  </body>\r\n</html>\r\n";
		const annotated = annotateHtmlAnchors(html);
		expect(annotated).toBe(html.replace("<main", '<main data-ui-id="page"'));
		expect(annotateHtmlAnchors(annotated)).toBe(annotated);
	});

	it("annotates semantic blocks and leaves existing ids alone", () => {
		const html = `<!doctype html><html><body>
			<header><h1>出行</h1></header>
			<main data-ui-id="hero"><section><h2>特价</h2></section><section class="deals"><h2>酒店</h2></section></main>
			<footer><p>页脚</p></footer>
		</body></html>`;

		const anchors = collectAnchors(annotateHtmlAnchors(html));

		expect(anchors.map((anchor) => anchor.id)).toEqual([
			"出行",
			"hero",
			"特价",
			"deals",
			"footer",
		]);
		expect(anchors.every((anchor) => anchor.count === 1)).toBe(true);
	});
});
