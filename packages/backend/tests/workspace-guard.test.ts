import { afterAll, describe, expect, it } from "bun:test";
import {
	linkSync,
	mkdirSync,
	mkdtempSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { workspaceGuardViolation } from "../src/core/agents/workspace-guard.ts";

const root = mkdtempSync(join(tmpdir(), "rendering-guard-"));
const cwd = join(root, "workspace");
const designRoot = join(root, "design-system");
const outside = join(root, "outside");
mkdirSync(join(cwd, "dist"), { recursive: true });
mkdirSync(join(designRoot, "components"), { recursive: true });
mkdirSync(outside, { recursive: true });
writeFileSync(join(designRoot, "components", "ui.css"), ".cw {}");
writeFileSync(join(outside, "secret.txt"), "secret");
writeFileSync(join(cwd, "brief.md"), "brief");
const options = { readRoots: [designRoot] };
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("workspace guard for direct tools", () => {
	it("keeps direct reads inside the task workspace and declared reference roots", () => {
		expect(
			workspaceGuardViolation("read", { path: "brief.md" }, cwd, options),
		).toBeUndefined();
		expect(
			workspaceGuardViolation(
				"read",
				{ path: join(designRoot, "components", "ui.css") },
				cwd,
				options,
			),
		).toBeUndefined();
		expect(
			workspaceGuardViolation(
				"read",
				{ path: join(outside, "secret.txt") },
				cwd,
				options,
			),
		).toBeTruthy();
	});

	it("allows searching reference roots but restricts writes to the workspace", () => {
		expect(
			workspaceGuardViolation(
				"write",
				{ path: "dist/index.html" },
				cwd,
				options,
			),
		).toBeUndefined();
		expect(
			workspaceGuardViolation(
				"write",
				{ path: join(designRoot, "components", "ui.css") },
				cwd,
				options,
			),
		).toBeTruthy();
		expect(
			workspaceGuardViolation(
				"edit",
				{ path: join(outside, "page.html") },
				cwd,
				options,
			),
		).toBeTruthy();
		expect(
			workspaceGuardViolation(
				"grep",
				{ pattern: "brand", path: designRoot },
				cwd,
				options,
			),
		).toBeUndefined();
		expect(
			workspaceGuardViolation(
				"find",
				{ pattern: "*.md", path: outside },
				cwd,
				options,
			),
		).toBeTruthy();
		expect(
			workspaceGuardViolation("ls", { path: root }, cwd, options),
		).toBeTruthy();
		expect(
			workspaceGuardViolation("ls", { path: "dist" }, cwd, options),
		).toBeUndefined();
	});

	it("blocks symlink escapes out of the workspace", () => {
		const linkRoot = mkdtempSync(join(root, "rendering-guard-link-"));
		symlinkSync(join(outside, "secret.txt"), join(linkRoot, "link.txt"));
		expect(
			workspaceGuardViolation(
				"read",
				{ path: join(linkRoot, "link.txt") },
				linkRoot,
			),
		).toBeTruthy();
	});

	it("enforces exact files and directory boundaries against aliases, dangling links and shared inodes", () => {
		const scoped = { writePaths: ["dist/index.html", "src/"] };
		mkdirSync(join(cwd, "src"));
		symlinkSync(join(outside, "missing"), join(cwd, "src/link"));
		symlinkSync(outside, join(cwd, "src/other"));
		linkSync(join(outside, "secret.txt"), join(cwd, "src/shared"));
		for (const tool of ["write", "append", "edit", "import_asset"]) {
			for (const path of ["dist/index.html", "src/ui/page.tsx"]) {
				expect(
					workspaceGuardViolation(tool, { path }, cwd, scoped),
				).toBeUndefined();
			}
			for (const path of [
				"src/../package.json",
				"src-copy/index.ts",
				"dist/index.html.bak",
				"src/link",
				"src/other/x",
				"src/shared",
				"ledger/task.md",
				"vite.config.js",
				"review/review.md",
				"/tmp/check11.py",
			]) {
				expect(
					workspaceGuardViolation(tool, { path }, cwd, scoped),
				).toBeTruthy();
			}
			expect(
				workspaceGuardViolation(tool, { path: "src/page.tsx" }, cwd, {
					writePaths: [],
				}),
			).toBeTruthy();
		}
		symlinkSync(join(outside, "secret.txt"), join(cwd, "can’t.md"));
		for (const path of [
			"can't.md",
			"~/file",
			"@../outside/secret.txt",
			pathToFileURL(join(outside, "secret.txt")).href,
		]) {
			expect(workspaceGuardViolation("read", { path }, cwd)).toBeTruthy();
		}
	});

	it("requires a host preview even for loopback and local files", () => {
		for (const url of [
			"about:blank",
			"http://127.0.0.1:8787/api",
			pathToFileURL(join(cwd, "dist/index.html")).href,
		]) {
			expect(
				workspaceGuardViolation(
					"mcp__playwright__browser_navigate",
					{ url },
					cwd,
					options,
				),
			).toBeTruthy();
		}
	});
});
