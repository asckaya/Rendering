import { dirname, join } from "node:path";
import { type DefaultTreeAdapterMap, parse } from "parse5";
import { z } from "zod";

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
		`目录 ${dir}/，共享样式 ${runtime.css}，交互脚本 ${runtime.js}。实现时用 import_asset 在对应标签中各嵌入一次。纯静态组件无需脚本。`,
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

/** Only explicit DOM instances opt in. A code sample inside a comment or script is not a component. */
export function componentEvidence(library: Library, html: string) {
	const declarations = new Set<string>();
	const styles: string[] = [];
	const scripts: string[] = [];
	function visit(node: DefaultTreeAdapterMap["node"]) {
		if ("tagName" in node) {
			if (node.tagName === "script" || node.tagName === "style") {
				const output = node.tagName === "script" ? scripts : styles;
				for (const child of node.childNodes)
					if ("value" in child) output.push(child.value);
				return;
			}
			const id = node.attrs.find(
				(attr) => attr.name === "data-component",
			)?.value;
			if (id) declarations.add(id);
		}
		if ("childNodes" in node) for (const child of node.childNodes) visit(child);
	}
	visit(parse(html));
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
