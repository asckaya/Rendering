import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { UiKit } from "./integrations/types.ts";
import type { Target } from "./target.ts";

const dependencies = z.record(z.string(), z.string());
const manifest = z.looseObject({
	dependencies: dependencies.optional(),
	devDependencies: dependencies.optional(),
});
const REACT_VERSION = "^19.3.1";
const VUE_VERSION = "^3.5.48";
const VITE_VERSION = "^8.4.1";
const REACT_PLUGIN_VERSION = "^6.3.1";
const VUE_PLUGIN_VERSION = "^6.1.2";

const frameworks = {
	"react-vite": {
		plugin: "react",
		version: REACT_PLUGIN_VERSION,
		dependencies: { react: REACT_VERSION, "react-dom": REACT_VERSION },
		root: "root",
		entry: "main.jsx",
		component: "App.jsx",
		imports: "import { createRoot } from 'react-dom/client';\n",
		mount: "createRoot(document.getElementById('root')).render(<App />);",
	},
	"vue-vite": {
		plugin: "vue",
		version: VUE_PLUGIN_VERSION,
		dependencies: { vue: VUE_VERSION },
		root: "app",
		entry: "main.js",
		component: "App.vue",
		imports: "",
		mount: "import { createApp } from 'vue';\n\ncreateApp(App).mount('#app');",
	},
};

export async function scaffold(
	target: Target,
	dir: string,
	kit?: UiKit,
): Promise<void> {
	if (target.id !== "react-vite" && target.id !== "vue-vite")
		throw new Error(`交付目标不使用 Vite：${target.id}`);
	if (kit && !kit.targets.includes(target.id))
		throw new Error(`组件库 ${kit.id} 不支持 ${target.id}`);
	const app = frameworks[target.id];
	const plugin = `@vitejs/plugin-${app.plugin}`;
	const imports = [
		"import { defineConfig } from 'vite';",
		`import ${app.plugin} from '${plugin}';`,
		...(kit?.vite?.imports ?? []),
	];
	const plugins = kit?.vite?.plugins ?? [`${app.plugin}()`];
	const files: Record<string, string> = {
		"package.json": JSON.stringify(
			{
				name: "page",
				private: true,
				type: "module",
				scripts: { dev: "vite", build: "vite build", preview: "vite preview" },
				dependencies: { ...app.dependencies, ...kit?.dependencies },
				devDependencies: { vite: VITE_VERSION, [plugin]: app.version },
			},
			null,
			2,
		),
		"vite.config.js": `${imports.join("\n")}\n\nexport default defineConfig({ base: './', plugins: [${plugins.join(", ")}] });\n`,
		"index.html": `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>页面</title>
</head>
<body>
<div id="${app.root}"></div>
<script type="module" src="/src/${app.entry}"></script>
</body>
</html>
`,
		[`src/${app.entry}`]: `${app.imports}import App from './${app.component}';\nimport './styles.css';\n\n${kit?.bootstrap ?? app.mount}\n`,
		"src/styles.css": kit?.styles ?? ":root {\n  color-scheme: light;\n}\n",
		...kit?.files,
	};

	for (const [relative, contents] of Object.entries(files)) {
		const path = join(dir, relative);
		if (existsSync(path)) {
			if (relative === "package.json" && kit) {
				const current = manifest.parse(
					JSON.parse(await readFile(path, "utf8")),
				);
				const missing = Object.entries(kit.dependencies).filter(
					([name]) =>
						!(name in (current.dependencies ?? {})) &&
						!(name in (current.devDependencies ?? {})),
				);
				if (missing.length > 0) {
					current.dependencies = {
						...current.dependencies,
						...Object.fromEntries(missing),
					};
					await writeFile(
						path,
						`${JSON.stringify(current, null, 2)}\n`,
						"utf8",
					);
				}
			}
			continue;
		}
		await mkdir(join(path, ".."), { recursive: true });
		await writeFile(path, contents, "utf8");
	}
}
