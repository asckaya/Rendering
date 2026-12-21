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

/**
 * Technical scaffold: only the minimum needed to run, with no design decisions.
 *
 * File-based targets split the page into slot files, one per expert,
 * which `App` assembles; otherwise parallel experts overwrite the same file.
 */
export async function scaffold(
	target: Target,
	dir: string,
	kit?: UiKit,
): Promise<readonly string[]> {
	const files: Record<string, string> = {};

	if (target.id === "react-vite") {
		const reactKit =
			kit?.targets.includes("react-vite") === true ? kit : undefined;
		files["package.json"] = JSON.stringify(
			{
				name: "page",
				private: true,
				type: "module",
				scripts: {
					dev: "vite",
					build: "vite build",
					preview: "vite preview",
				},
				dependencies: {
					react: REACT_VERSION,
					"react-dom": REACT_VERSION,
					...(reactKit?.dependencies ?? {}),
				},
				devDependencies: {
					vite: VITE_VERSION,
					"@vitejs/plugin-react": REACT_PLUGIN_VERSION,
				},
			},
			null,
			2,
		);
		const viteImports = [
			"import { defineConfig } from 'vite';",
			"import react from '@vitejs/plugin-react';",
			...(reactKit?.vite?.imports ?? []),
		];
		const vitePlugins = reactKit?.vite?.plugins ?? ["react()"];
		files["vite.config.js"] =
			`${viteImports.join("\n")}\n\nexport default defineConfig({ base: './', plugins: [${vitePlugins.join(", ")}] });\n`;
		files["index.html"] =
			'<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>页面</title>\n</head>\n<body>\n<div id="root"></div>\n<script type="module" src="/src/main.jsx"></script>\n</body>\n</html>\n';
		const bootstrap = reactKit?.bootstrap;
		const mount =
			bootstrap === undefined
				? "createRoot(document.getElementById('root')).render(<App />);"
				: bootstrap;
		files["src/main.jsx"] =
			`import { createRoot } from 'react-dom/client';\nimport App from './App.jsx';\nimport './styles.css';\n\n${mount}\n`;
		files["src/styles.css"] =
			reactKit?.styles ?? ":root {\n  color-scheme: light;\n}\n";

		// No file partition: App and components both belong to the agent, and order avoids conflicts.
		files["src/App.jsx"] =
			"export default function App() {\n  return <main><h1>待生成</h1></main>;\n}\n";
		if (kit?.targets.includes(target.id)) Object.assign(files, kit.files);
	}

	if (target.id === "vue-vite") {
		const vueKit = kit?.targets.includes("vue-vite") === true ? kit : undefined;
		files["package.json"] = JSON.stringify(
			{
				name: "page",
				private: true,
				type: "module",
				scripts: {
					dev: "vite",
					build: "vite build",
					preview: "vite preview",
				},
				dependencies: {
					vue: VUE_VERSION,
					...(vueKit?.dependencies ?? {}),
				},
				devDependencies: {
					vite: VITE_VERSION,
					"@vitejs/plugin-vue": VUE_PLUGIN_VERSION,
				},
			},
			null,
			2,
		);
		const viteImports = [
			"import { defineConfig } from 'vite';",
			"import vue from '@vitejs/plugin-vue';",
			...(vueKit?.vite?.imports ?? []),
		];
		const vitePlugins = vueKit?.vite?.plugins ?? ["vue()"];
		files["vite.config.js"] =
			`${viteImports.join("\n")}\n\nexport default defineConfig({ base: './', plugins: [${vitePlugins.join(", ")}] });\n`;
		files["index.html"] =
			'<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>页面</title>\n</head>\n<body>\n<div id="app"></div>\n<script type="module" src="/src/main.js"></script>\n</body>\n</html>\n';
		const bootstrap =
			vueKit?.bootstrap ??
			"import { createApp } from 'vue';\n\ncreateApp(App).mount('#app');";
		files["src/main.js"] =
			`import App from './App.vue';\nimport './styles.css';\n\n${bootstrap}\n`;
		files["src/styles.css"] =
			vueKit?.styles ?? ":root {\n  color-scheme: light;\n}\n";
		files["src/App.vue"] =
			"<script setup>\n</script>\n\n<template>\n  <main><h1>待生成</h1></main>\n</template>\n";
		if (kit?.targets.includes(target.id)) Object.assign(files, kit.files);
	}

	const written: string[] = [];
	for (const [relative, contents] of Object.entries(files)) {
		const path = join(dir, relative);
		if (existsSync(path)) {
			if (relative === "package.json" && kit?.targets.includes(target.id)) {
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
					written.push(relative);
				}
			}
			continue;
		}
		await mkdir(join(path, ".."), { recursive: true });
		await writeFile(path, contents, "utf8");
		written.push(relative);
	}

	return written;
}
