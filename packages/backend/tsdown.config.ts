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
	// The headless server runs on Node >=26; bundle for the oldest supported host.
	target: "node24",
	platform: "node",
	// The package is private and exports types from source; skip declaration emit.
	// This also avoids TypeScript 7.0's deprecated tsgo dts generator.
	dts: false,
	clean: true,
	outDir: "dist",
});
