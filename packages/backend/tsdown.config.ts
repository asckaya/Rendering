import { defineConfig } from "tsdown";

/**
 * Backend build: ESM bundling for a headless server, one output per entry point.
 * Extensionless imports stay valid because the bundler resolves them, not Node.
 */
export default defineConfig({
	entry: [
		"src/index.ts",
		"src/contracts.ts",
		"src/core/infra/preview-feedback.ts",
		"src/modes/http/main.ts",
	],
	format: ["esm"],
	// Electron 45 embeds Node 24; the headless server runs on >=26. Bundle for the oldest host.
	target: "node24",
	platform: "node",
	dts: true,
	clean: true,
	outDir: "dist",
});
