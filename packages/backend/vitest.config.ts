import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		include: ["tests/**/*.test.ts"],
		environment: "node",
		// 工作流用例会真的起 Chrome 跑四档断点，默认 5s 不够
		testTimeout: 30_000,
	},
});
