import { readdir, readFile, writeFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { parse } from "@babel/parser";
import { isMissingPath } from "../../utils/errors.ts";

const TAGS = new Set([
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

interface AstNode {
	readonly type?: string;
	readonly start?: number;
	readonly end?: number;
	readonly name?: {
		readonly type?: string;
		readonly name?: string;
		readonly end?: number;
	};
	readonly attributes?: readonly {
		readonly type?: string;
		readonly name?: { readonly name?: string };
		readonly value?: {
			readonly type?: string;
			readonly value?: unknown;
			readonly expression?: {
				readonly type?: string;
				readonly value?: unknown;
			};
		};
	}[];
}

function slug(value: string): string {
	return (
		value
			.replace(/([a-z0-9])([A-Z])/gu, "$1-$2")
			.toLowerCase()
			.replace(/[^\p{L}\p{N}]+/gu, "-")
			.replace(/^-+|-+$/gu, "") || "block"
	);
}

function walk(value: unknown, visit: (node: AstNode) => void): void {
	if (Array.isArray(value)) {
		for (const item of value) walk(item, visit);
		return;
	}
	if (!value || typeof value !== "object") return;
	const node = value as AstNode;
	if (typeof node.type === "string") visit(node);
	for (const [key, child] of Object.entries(value)) {
		if (key === "loc" || key === "extra") continue;
		walk(child, visit);
	}
}

function parserPlugins(file: string) {
	const extension = extname(file);
	return extension === ".tsx" || extension === ".ts"
		? (["jsx", "typescript"] as const)
		: (["jsx"] as const);
}

/**
 * Add source-level anchors to JSX semantic blocks.
 *
 * A real parser is used instead of a tag regex: `>` inside an attribute value or an embedded
 * template literal must not end the opening tag. Parsing happens before Vite builds, so the
 * delivered source, the preview and the feedback validator all read the same ids. A component
 * rendered more than once still produces the same source ids; the preview bridge resolves
 * per-instance suffixes.
 */
function attributeValue(
	attribute: NonNullable<AstNode["attributes"]>[number],
): string | undefined {
	const value = attribute.value;
	if (value?.type === "StringLiteral" && typeof value.value === "string")
		return value.value;
	if (
		value?.type === "JSXExpressionContainer" &&
		value.expression?.type === "StringLiteral" &&
		typeof value.expression.value === "string"
	)
		return value.expression.value;
	return undefined;
}

function candidate(node: AstNode, tag: string, prefix: string): string {
	const attributes = new Map<string, string>();
	for (const attribute of node.attributes ?? []) {
		const name = attribute.name?.name;
		if (!name) continue;
		const value = attributeValue(attribute);
		if (value !== undefined) attributes.set(name, value);
	}
	for (const key of ["id", "data-section", "aria-label"]) {
		const value = attributes.get(key);
		if (value) return `${prefix}-${slug(value)}`;
	}
	const className = attributes.get("className") ?? attributes.get("class");
	if (className) {
		for (const token of className.split(/\s+/u)) {
			if (token.length >= 3) return `${prefix}-${slug(token)}`;
		}
	}
	return `${prefix}-${tag}`;
}

export function annotateJsxSource(code: string, file: string): string {
	const ast = parse(code, {
		sourceType: "module",
		plugins: [...parserPlugins(file)],
	});
	const prefix = slug(basename(file).replace(/\.[jt]sx?$/u, ""));
	const edits: { at: number; text: string }[] = [];
	const used = new Map<string, number>();

	walk(ast.program, (node) => {
		if (node.type !== "JSXOpeningElement") return;
		if (node.name?.type !== "JSXIdentifier") return;
		const tag = node.name.name;
		if (!tag || !TAGS.has(tag)) return;
		const existing = node.attributes?.some(
			(attribute) =>
				attribute.type === "JSXAttribute" &&
				attribute.name?.name === "data-ui-id",
		);
		if (existing) return;
		const at = node.name.end;
		if (at === undefined) return;
		const base = candidate(node, tag, prefix);
		const count = (used.get(base) ?? 0) + 1;
		used.set(base, count);
		const id = count === 1 ? base : `${base}-${count}`;
		edits.push({ at, text: ` data-ui-id="${id}"` });
	});

	edits.sort((left, right) => right.at - left.at);
	let output = code;
	for (const edit of edits) {
		output = `${output.slice(0, edit.at)}${edit.text}${output.slice(edit.at)}`;
	}
	return output;
}

/** Rewrite the target's JSX/TSX source in place and return the number of changed files. */
export async function annotateSourceDirectory(
	workspace: string,
	source: string,
): Promise<number> {
	const root = join(workspace, source);
	let entries: string[];
	try {
		entries = await readdir(root, { recursive: true });
	} catch (error) {
		if (isMissingPath(error)) return 0;
		throw error;
	}
	let changed = 0;
	for (const file of entries) {
		if (!/\.[jt]sx$/u.test(file) || file.includes("node_modules")) continue;
		const path = join(root, file);
		const before = await readFile(path, "utf8");
		const after = annotateJsxSource(before, file);
		if (after === before) continue;
		await writeFile(path, after, "utf8");
		changed += 1;
	}
	return changed;
}
