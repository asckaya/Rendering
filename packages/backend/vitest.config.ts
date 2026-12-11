import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
	// Tests load rendering.config.ts, which imports this package: resolve it from source, not dist.
	resolve: {
		alias: {
			"@rendering/backend/contracts": resolve(
				import.meta.dirname,
				"src/contracts.ts",
			),
			"@rendering/backend/preview-feedback": resolve(
				import.meta.dirname,
				"src/core/infra/preview-feedback.ts",
			),
		},
	},
	test: {
		include: ["tests/**/*.test.ts"],
		// Tests exercise failure paths on purpose; the log stays quiet unless asked for.
		env: { RENDERING_LOG: process.env.RENDERING_LOG ?? "error" },
		environment: "node",
		// 工作流用例会真的起 Chrome 跑四档断点，默认 5s 不够
		testTimeout: 30_000,
		// 文件之间并行；用例自己拿 0 号端口和临时目录，不需要串行。
		// 上限按核数的一半，留给真实 Chrome 会话的 CPU 与内存。
		maxWorkers: "50%",
		coverage: {
			provider: "v8",
			include: ["src/**/*.ts"],
			// 适配器与 CLI 入口只在真实进程里跑，覆盖率由端到端验证，而不是单元测试
			exclude: ["src/modes/**", "src/index.ts", "src/contracts.ts"],
			reporter: ["text", "lcov"],
			reportsDirectory: "coverage",
		},
	},
});
