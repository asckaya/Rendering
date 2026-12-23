import { readFile, realpath, stat } from "node:fs/promises";
import { dirname, join, sep } from "node:path";
import { type DefaultTreeAdapterMap, parse } from "parse5";
import { z } from "zod";
import { isMissingPath } from "../../utils/errors.ts";

const file = z.string().regex(/^[\w-][\w.-]*$/u);
const component = z.object({
	id: z.string().regex(/^[a-z0-9-]+$/u),
	name: z.string().min(1),
	demo: file,
	check: z.strictObject({
		style: z.string().min(1),
		script: z.string().min(1).optional(),
	}),
});

const index = z.object({
	runtime: z.object({ css: file, js: file, tokens: file }),
	components: z.array(component),
	compositions: z.array(component),
});

export function htmlComponents(path: string, source: string) {
	const { runtime, components, compositions } = index.parse(JSON.parse(source));
	const items = [...components, ...compositions];
	if (new Set(items.map((item) => item.id)).size !== items.length)
		throw new Error(`组件 id 重复：${path}`);
	const dir = dirname(path);
	return { path, dir, items, runtime };
}
type Library = ReturnType<typeof htmlComponents>;

export function componentContext({ dir, items, path, runtime }: Library) {
	return [
		"## 可选 HTML 组件（仅用于需求匹配的区块）",
		`只读所选示例，取 .ui-demo__stage 内的结构并保留 data-component 和交互钩子。状态和键盘契约见 ${path}。`,
		`目录 ${dir}/，共享样式 ${runtime.css}，交互脚本 ${runtime.js}。用 import_asset 复制后相对引用，或嵌入对应标签，各引入一次。纯静态组件无需脚本。`,
		...items.map(
			({ name, demo, check }) =>
				`- ${name} → ${demo}${check.script ? "" : "（静态）"}`,
		),
	].join("\n");
}

export function componentFiles({ dir, items, path, runtime }: Library) {
	return [
		path,
		...[...Object.values(runtime), ...items.map((item) => item.demo)].map(
			(file) => join(dir, file),
		),
	];
}

/** Resolve only local resources the preview server could actually serve. */
async function localCode(root: string, reference: string) {
	const origin = "https://preview.invalid";
	const url = URL.parse(reference, origin);
	if (!url || url.origin !== origin || !url.pathname.match(/\.(css|m?js)$/iu))
		return;
	let path: string;
	try {
		path = decodeURIComponent(url.pathname);
	} catch (error) {
		if (error instanceof URIError) return;
		throw error;
	}
	if (
		path.includes("\0") ||
		path.split("/").some((part) => part.startsWith("."))
	)
		return;
	const file = join(root, path);
	if (!file.startsWith(root + sep)) return;
	try {
		if ((await realpath(file)) !== file) return;
		const info = await stat(file);
		if (!info.isFile() || info.nlink !== 1) return;
		return await readFile(file, "utf8");
	} catch (error) {
		if (isMissingPath(error)) return;
		throw error;
	}
}

export async function pageCode(html: string, workspace: string) {
	const declarations = new Set<string>();
	const styles: string[] = [];
	const scripts: string[] = [];
	const links = new Map<string, string[]>();
	function visit(node: DefaultTreeAdapterMap["node"]) {
		if ("tagName" in node) {
			const attr = (name: string) =>
				node.attrs.find((item) => item.name === name)?.value;
			if (
				node.tagName === "link" &&
				attr("rel")?.toLowerCase().split(/\s+/u).includes("stylesheet")
			) {
				const href = attr("href");
				if (href) links.set(href, styles);
				return;
			}
			const src = attr("src");
			if (node.tagName === "script" && src !== undefined) {
				links.set(src, scripts);
				return;
			}
			if (node.tagName === "script" || node.tagName === "style") {
				const output = node.tagName === "script" ? scripts : styles;
				for (const child of node.childNodes)
					if ("value" in child) output.push(child.value);
				return;
			}
			const id = attr("data-component");
			if (id) declarations.add(id);
		}
		if ("childNodes" in node) for (const child of node.childNodes) visit(child);
	}
	visit(parse(html));
	const root = join(await realpath(workspace), "dist");
	const linked: string[] = [];
	const missing: string[] = [];
	for (const [ref, output] of links) {
		const code = await localCode(root, ref);
		if (code === undefined) missing.push(ref);
		else {
			output.push(code);
			linked.push(code);
		}
	}
	return { declarations, styles, scripts, linked, missing };
}

/** Only explicit DOM instances opt in. A code sample inside a comment or script is not a component. */
export function componentEvidence(
	library: Library,
	{ declarations, styles, scripts }: Awaited<ReturnType<typeof pageCode>>,
) {
	const selected = library.items.filter(({ id }) => declarations.has(id));
	const missing = selected.flatMap(({ id, check }) => {
		const markers = [];
		if (!styles.some((css) => css.includes(check.style)))
			markers.push(check.style);
		const script = check.script;
		if (script && !scripts.some((js) => js.includes(script)))
			markers.push(script);
		return markers.length ? [`${id} 缺少 ${markers.join("、")}`] : [];
	});
	return { count: selected.length, missing };
}
