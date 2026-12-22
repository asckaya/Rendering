import { afterEach, describe, expect, it } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveUiKitFor } from "../src/core/design/integrations/ui-kits.ts";
import { scaffold } from "../src/core/design/scaffold.ts";
import { resolveTarget } from "../src/core/design/target.ts";

const dirs: string[] = [];

afterEach(async () => {
	await Promise.all(
		dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
	);
});

describe("React scaffold", () => {
	it("uses the configured React, Vite, Tailwind and Base UI versions", async () => {
		const dir = await mkdtemp(join(tmpdir(), "react-scaffold-"));
		dirs.push(dir);
		const target = resolveTarget("react-vite");
		await scaffold(target, dir, resolveUiKitFor(target.id));

		const pkg = JSON.parse(
			await readFile(join(dir, "package.json"), "utf8"),
		) as {
			dependencies: Record<string, string>;
			devDependencies: Record<string, string>;
		};
		expect(pkg.dependencies.react).toBe("^19.3.1");
		expect(pkg.dependencies["@base-ui/react"]).toBe("^1.9.0");
		expect(pkg.dependencies.tailwindcss).toBe("^4.3.5");
		expect(pkg.devDependencies.vite).toBe("^8.4.1");
		expect(pkg.devDependencies["@vitejs/plugin-react"]).toBe("^6.3.1");

		const vite = await readFile(join(dir, "vite.config.js"), "utf8");
		expect(vite).toContain("@tailwindcss/vite");
		expect(vite).toContain("tailwindcss()");
		const styles = await readFile(join(dir, "src/styles.css"), "utf8");
		expect(styles).toContain('@import "tailwindcss"');
		expect(target.source).toBe("src");
		const main = await readFile(join(dir, "src/main.jsx"), "utf8");
		expect(main).not.toContain("ui-anchor-runtime");
		await expect(readFile(join(dir, "src/App.jsx"))).rejects.toMatchObject({
			code: "ENOENT",
		});
		await expect(
			readFile(join(dir, "src/ui-anchor-runtime.js"), "utf8"),
		).rejects.toThrow();
	});
});

describe("Vue scaffold", () => {
	it("uses the configured Vue, Vite and Vue plugin versions with the configured mount point", async () => {
		const dir = await mkdtemp(join(tmpdir(), "vue-scaffold-"));
		dirs.push(dir);
		const target = resolveTarget("vue-vite");
		await scaffold(target, dir);

		const pkg = JSON.parse(
			await readFile(join(dir, "package.json"), "utf8"),
		) as {
			dependencies: Record<string, string>;
			devDependencies: Record<string, string>;
		};
		expect(pkg.dependencies.vue).toBe("^3.5.48");
		expect(pkg.dependencies.react).toBeUndefined();
		expect(pkg.devDependencies.vite).toBe("^8.4.1");
		expect(pkg.devDependencies["@vitejs/plugin-vue"]).toBe("^6.1.2");

		const vite = await readFile(join(dir, "vite.config.js"), "utf8");
		expect(vite).toContain("import vue from '@vitejs/plugin-vue';");
		expect(vite).toContain("plugins: [vue()]");
		const html = await readFile(join(dir, "index.html"), "utf8");
		expect(html).toContain('<div id="app"></div>');
		expect(html).toContain('src="/src/main.js"');
		const main = await readFile(join(dir, "src/main.js"), "utf8");
		expect(main).toContain("import App from './App.vue';");
		expect(main).toContain("import './styles.css';");
		expect(main).toContain("createApp(App).mount('#app')");
		await expect(readFile(join(dir, "src/App.vue"))).rejects.toMatchObject({
			code: "ENOENT",
		});
		expect(target.source).toBe("src");
	});

	it("applies a Vue UI kit dependency and bootstrap", async () => {
		const dir = await mkdtemp(join(tmpdir(), "vue-kit-scaffold-"));
		dirs.push(dir);
		const target = resolveTarget("vue-vite");
		const kit = resolveUiKitFor(target.id, "element-plus");
		await scaffold(target, dir, kit);

		const pkg = JSON.parse(
			await readFile(join(dir, "package.json"), "utf8"),
		) as {
			dependencies: Record<string, string>;
			devDependencies: Record<string, string>;
		};
		expect(pkg.dependencies.vue).toBe("^3.5.48");
		expect(pkg.dependencies["element-plus"]).toBe("^2.14.9");
		expect(pkg.devDependencies["@vitejs/plugin-vue"]).toBe("^6.1.2");
		const main = await readFile(join(dir, "src/main.js"), "utf8");
		expect(main).toContain("ElementPlus");
		expect(main).toContain("zhCn");
		expect(main).toContain("use(ElementPlus, { locale: zhCn })");
	});
});
