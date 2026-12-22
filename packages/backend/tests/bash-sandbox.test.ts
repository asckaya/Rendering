import { afterAll, describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { SandboxManager } from "@anthropic-ai/sandbox-runtime";
import { sandboxedBashOperations } from "../src/core/agents/bash-sandbox.ts";

const supported =
	SandboxManager.isSupportedPlatform() &&
	SandboxManager.checkDependencies().errors.length === 0;

describe.skipIf(process.platform === "win32" || !supported)(
	"OS-level bash sandbox",
	() => {
		const workspace = mkdtempSync(join(tmpdir(), "rendering-sandbox-test-"));
		const operations = sandboxedBashOperations(workspace, []);
		afterAll(() => rmSync(workspace, { recursive: true, force: true }));

		async function run(command: string) {
			const chunks: Buffer[] = [];
			const result = await operations.exec(command, workspace, {
				onData: (data) => chunks.push(data),
			});
			return {
				exitCode: result.exitCode,
				output: Buffer.concat(chunks).toString("utf8"),
			};
		}

		it("allows workspace files and blocks the home credential store and outside writes", async () => {
			const local = await run("echo hello > file.txt && cat file.txt");
			expect(local.exitCode).toBe(0);
			expect(local.output).toContain("hello");

			const homeSecret = `${homedir()}/.pi/agent/auth.json`;
			const protectedRead = await run(
				`if cat '${homeSecret}' >/dev/null 2>&1; then echo LEAK; else echo BLOCKED; fi`,
			);
			expect(protectedRead.exitCode).toBe(0);
			expect(protectedRead.output).toContain("BLOCKED");

			const escapePath = `/tmp/rendering-sandbox-escape-${process.pid}.txt`;
			const outsideWrite = await run(
				`if echo x > '${escapePath}' 2>/dev/null; then echo LEAK; else echo BLOCKED; fi`,
			);
			expect(outsideWrite.exitCode).toBe(0);
			expect(outsideWrite.output).toContain("BLOCKED");
			expect(existsSync(escapePath)).toBe(false);
		});

		it("lets a local API server and curl self-test work while external network is blocked", async () => {
			writeFileSync(
				join(workspace, "local-api.mjs"),
				`import http from "node:http";
import { execFile } from "node:child_process";
const server = http.createServer((_request, response) => response.end("api-ok"));
server.listen(0, "127.0.0.1", () => {
  const port = server.address().port;
  execFile("curl", ["-sS", \`http://127.0.0.1:\${port}/\`], (error, stdout) => {
    console.log(stdout);
    server.close();
    process.exit(error ? 1 : 0);
  });
});
`,
			);
			const localApi = await run("node local-api.mjs");
			expect(localApi.exitCode).toBe(0);
			expect(localApi.output).toContain("api-ok");

			const external = await run(
				"curl -sS --max-time 3 https://example.com >/dev/null 2>&1; echo $?",
			);
			expect(external.exitCode).toBe(0);
			expect(external.output.trim()).not.toBe("0");
		});
	},
);
