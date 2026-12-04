import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { UiKit } from "./integrations/types.ts";
import type { Target } from "./target.ts";

const REACT_VERSION = "^19.3.1";
const VITE_VERSION = "^8.4.1";
const REACT_PLUGIN_VERSION = "^6.3.1";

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
			`${viteImports.join("\n")}\n\nexport default defineConfig({ plugins: [${vitePlugins.join(", ")}] });\n`;
		files["index.html"] =
			'<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>页面</title>\n</head>\n<body>\n<div id="root"></div>\n<script type="module" src="/src/main.jsx"></script>\n</body>\n</html>\n';
		const bootstrap = reactKit?.bootstrap;
		const mount =
			bootstrap === undefined
				? "createRoot(document.getElementById('root')).render(<App />);"
				: bootstrap;
		files["src/main.jsx"] =
			`import { createRoot } from 'react-dom/client';\nimport App from './App.jsx';\nimport './styles.css';\nimport './ui-anchor-runtime.js';\n\n${mount}\n`;
		files["src/styles.css"] =
			reactKit?.styles ?? ":root {\n  color-scheme: light;\n}\n";
		files["src/ui-anchor-runtime.js"] = `const normalize = () => {
  const used = new Set();
  for (const element of document.querySelectorAll('[data-ui-id]')) {
    const base = element.getAttribute('data-ui-id');
    if (!base) continue;
    let id = base;
    let index = 1;
    while (used.has(id)) {
      index += 1;
      id = base + '-' + index;
    }
    used.add(id);
    if (element.getAttribute('data-ui-id') !== id) {
      element.setAttribute('data-ui-id', id);
    }
  }
};

const observer = new MutationObserver(() => queueMicrotask(normalize));
observer.observe(document.documentElement, {
  childList: true,
  subtree: true,
  attributes: true,
  attributeFilter: ['data-ui-id'],
});
normalize();
`;

		// No file partition: App and components both belong to the agent, and order avoids conflicts.
		files["src/App.jsx"] =
			"export default function App() {\n  return <main><h1>待生成</h1></main>;\n}\n";
	}

	const written: string[] = [];
	for (const [relative, contents] of Object.entries(files)) {
		const path = join(dir, relative);
		if (existsSync(path)) continue;
		await mkdir(join(path, ".."), { recursive: true });
		await writeFile(path, contents, "utf8");
		written.push(relative);
	}

	return written;
}
