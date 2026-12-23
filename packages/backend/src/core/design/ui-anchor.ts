import type { DefaultTreeAdapterMap } from "parse5";
import { parse } from "parse5";

type Node = DefaultTreeAdapterMap["node"];
type Element = DefaultTreeAdapterMap["element"];

/**
 * Blocks a person can point at in a delivered page.
 *
 * The list is deliberately about meaning, not every wrapper div: annotating every node turns
 * the anchor map into noise and makes a duplicate id far more likely than a useful target.
 */
const ANCHOR_TAGS = new Set([
	"header",
	"nav",
	"main",
	"footer",
	"section",
	"article",
	"aside",
	"form",
	"dialog",
	"button",
]);

const KEBAB = /^[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*$/u;

function attributes(element: Element): Map<string, string> {
	return new Map(
		element.attrs.map((attribute) => [attribute.name, attribute.value]),
	);
}

function textOf(node: Node): string {
	if (node.nodeName === "#text") return "value" in node ? node.value : "";
	if (!("childNodes" in node)) return "";
	return node.childNodes.map(textOf).join(" ").trim();
}

function slug(value: string): string {
	return value
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, "-")
		.replace(/^-+|-+$/gu, "");
}

function candidate(element: Element, tag: string): string {
	const attrs = attributes(element);
	const explicit = attrs.get("id") ?? attrs.get("data-section") ?? "";
	const explicitSlug = slug(explicit);
	if (explicitSlug.length > 0) return explicitSlug;

	const label = attrs.get("aria-label") ?? "";
	const labelSlug = slug(label);
	if (labelSlug.length > 0) return labelSlug;

	const className = attrs.get("class") ?? "";
	for (const token of className.split(/\s+/u)) {
		const classSlug = slug(token);
		if (classSlug.length >= 3) return classSlug;
	}

	const heading = element.childNodes.find(
		(child): child is Element =>
			"tagName" in child && /^h[1-3]$/u.test(child.tagName),
	);
	const headingSlug = slug(heading === undefined ? "" : textOf(heading));
	if (headingSlug.length > 0) return headingSlug;

	return tag;
}

function unique(base: string, used: Set<string>): string {
	const normalized = KEBAB.test(base) ? base : "block";
	let index = 1;
	let id = normalized;
	while (used.has(id)) {
		index += 1;
		id = `${normalized}-${index}`;
	}
	used.add(id);
	return id;
}

function walk(
	node: Node,
	used: Set<string>,
	insertions: Map<number, string>,
): void {
	if ("tagName" in node) {
		const attrs = attributes(node);
		const existing = attrs.get("data-ui-id");
		const start = node.sourceCodeLocation?.startTag;
		if (existing !== undefined) {
			if (existing.length > 0) used.add(existing);
		} else if (start && ANCHOR_TAGS.has(node.tagName)) {
			const id = unique(candidate(node, node.tagName), used);
			insertions.set(
				start.startOffset + 1 + node.tagName.length,
				` data-ui-id="${id}"`,
			);
		}

		if (node.nodeName === "template" && "content" in node) {
			for (const child of node.content.childNodes)
				walk(child, used, insertions);
		}
	}

	if ("childNodes" in node) {
		for (const child of node.childNodes) walk(child, used, insertions);
	}
}

/**
 * Add stable `data-ui-id` anchors to semantic blocks at build time.
 *
 * The id is derived from the element's own id/aria-label/class/heading, then made unique with a
 * numeric suffix. Existing anchors are preserved. This is source-level annotation: the delivered
 * HTML contains the ids, so feedback and the map check read the same document.
 */
export function annotateHtmlAnchors(html: string): string {
	if (html.trim().length === 0) return html;
	// Serializing the tree would rewrite whitespace, entities and quotes in the formatted source.
	const insertions = new Map<number, string>();
	walk(parse(html, { sourceCodeLocationInfo: true }), new Set(), insertions);
	let cursor = 0;
	let output = "";
	for (const [at, attribute] of [...insertions].sort(([a], [b]) => a - b)) {
		output += html.slice(cursor, at) + attribute;
		cursor = at;
	}
	return output + html.slice(cursor);
}
