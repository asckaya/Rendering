import { describe, expect, it } from "bun:test";
import { createLogger } from "../src/utils/log.ts";

describe("logger", () => {
	it("redacts secrets and honours the level", () => {
		const previous = process.env.RENDERING_LOG;
		const lines: string[] = [];
		const original = process.stderr.write.bind(process.stderr);
		process.stderr.write = ((chunk: string) => {
			lines.push(String(chunk));
			return true;
		}) as typeof process.stderr.write;
		try {
			process.env.RENDERING_LOG = "info";
			const log = createLogger("test");
			log.debug("hidden");
			log.info("call failed", { authorization: "Bearer abc123" });
			expect(lines.join("")).not.toContain("hidden");
			expect(lines.join("")).toContain("INFO test");
			expect(lines.join("")).not.toContain("abc123");
		} finally {
			process.stderr.write = original;
			if (previous === undefined) delete process.env.RENDERING_LOG;
			else process.env.RENDERING_LOG = previous;
		}
	});
});
