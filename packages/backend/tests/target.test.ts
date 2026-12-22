import { describe, expect, it } from "bun:test";
import {
	entryOf,
	previewEntryOf,
	resolveTarget,
	sourceOf,
	TARGETS,
} from "../src/core/design/target.ts";

describe("delivery targets", () => {
	it("a static page is its own entry", () => {
		const target = resolveTarget("static-html");
		expect(entryOf(target)).toBe("dist/index.html");
		expect(previewEntryOf(target)).toBe("dist/index.html");
	});

	it("directory targets have no single-file entry and never hard-code index.html", () => {
		for (const id of ["react-vite", "vue-vite"]) {
			const target = resolveTarget(id);
			// The delivery contract is the whole dist/, not a single file
			expect(entryOf(target)).toBeUndefined();
			expect(target.artifacts).toContain("dist");
			// Only the preview entry needs index.html
			expect(previewEntryOf(target)).toBe("dist/index.html");
			expect(sourceOf(target)).toBe("src");
			expect(target.install).toBe("pnpm install --prefer-offline");
			expect(target.lockfile).toBe("pnpm-lock.yaml");
		}
	});

	it("ArkTS offers no preview entry", () => {
		const target = resolveTarget("arkts");
		expect(target.preview).toBe(false);
		expect(entryOf(target)).toBeUndefined();
	});

	it("an unknown target falls back to static", () => {
		expect(resolveTarget("nope").id).toBe("static-html");
		expect(TARGETS.length).toBeGreaterThanOrEqual(4);
	});
});
