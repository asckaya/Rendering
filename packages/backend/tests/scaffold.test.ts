import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveUiKitFor } from "../src/core/design/integrations/ui-kits.ts";
import { scaffold } from "../src/core/design/scaffold.ts";
import { resolveTarget, sourceOf } from "../src/core/design/target.ts";

const dirs: string[] = [];

afterEach(async () => {
	await Promise.all(
		dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
	);
});

describe("React scaffold", () => {
	it("uses current React, Vite, Tailwind 4 and Base UI", async () => {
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
		expect(sourceOf(target)).toBe("src");
		const main = await readFile(join(dir, "src/main.jsx"), "utf8");
		expect(main).toContain("./ui-anchor-runtime.js");
		const runtime = await readFile(
			join(dir, "src/ui-anchor-runtime.js"),
			"utf8",
		);
		expect(runtime).toContain("MutationObserver");
	});
});
