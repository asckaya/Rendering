import { afterAll, describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { SandboxManager } from "@anthropic-ai/sandbox-runtime";
import { runSandboxed } from "../src/core/infra/build-sandbox.ts";

const supported =
	SandboxManager.isSupportedPlatform() &&
	SandboxManager.checkDependencies().errors.length === 0;

describe.skipIf(!supported)("OS-level build sandbox", () => {
	const workspace = mkdtempSync(join(tmpdir(), "rendering-sandbox-test-"));

	afterAll(() => rmSync(workspace, { recursive: true, force: true }));

	const run = (command: string) => runSandboxed(command, { cwd: workspace });

	it("allows workspace files and blocks the home credential store and outside writes", async () => {
		const local = await run("echo hello > file.txt && cat file.txt");
		expect(local).toContain("hello");

		const homeSecret = `${homedir()}/.pi/agent/auth.json`;
		const protectedRead = await run(
			`if cat '${homeSecret}' >/dev/null 2>&1; then echo LEAK; else echo BLOCKED; fi`,
		);
		expect(protectedRead).toContain("BLOCKED");

		const escapePath = `/tmp/rendering-sandbox-escape-${process.pid}.txt`;
		const outsideWrite = await run(
			`if echo x > '${escapePath}' 2>/dev/null; then echo LEAK; else echo BLOCKED; fi`,
		);
		expect(outsideWrite).toContain("BLOCKED");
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
		expect(localApi).toContain("api-ok");

		const external = await run(
			"curl -sS --max-time 3 https://example.com >/dev/null 2>&1; echo $?",
		);
		expect(external.trim()).not.toBe("0");
	});
});
