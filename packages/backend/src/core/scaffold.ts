import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { UiKit } from "./integrations/types.ts";
import type { Target } from "./target.ts";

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
		files["package.json"] = JSON.stringify(
			{
				name: "page",
				private: true,
				type: "module",
				scripts: { build: "vite build" },
				dependencies: {
					react: "^19.0.0",
					"react-dom": "^19.0.0",
					...(kit?.targets.includes("react-vite") === true
						? kit.dependencies
						: {}),
				},
				devDependencies: { vite: "^7.0.0", "@vitejs/plugin-react": "^5.0.0" },
			},
			null,
			2,
		);
		files["vite.config.js"] =
			"import { defineConfig } from 'vite';\nimport react from '@vitejs/plugin-react';\n\nexport default defineConfig({ plugins: [react()] });\n";
		files["index.html"] =
			'<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>页面</title>\n</head>\n<body>\n<div id="root"></div>\n<script type="module" src="/src/main.jsx"></script>\n</body>\n</html>\n';
		const bootstrap = kit?.bootstrap === undefined ? "" : `${kit.bootstrap}\n`;
		files["src/main.jsx"] =
			`import { createRoot } from 'react-dom/client';\nimport App from './App.jsx';\nimport './styles.css';\n${bootstrap}\ncreateRoot(document.getElementById('root')).render(<App />);\n`;
		files["src/styles.css"] = ":root {\n  color-scheme: light;\n}\n";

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
