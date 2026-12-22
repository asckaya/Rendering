import { describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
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
const options = { readRoots: [designRoot] };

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

	it("keeps direct writes, edits, searches and listings inside the task workspace", () => {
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
		).toBeTruthy();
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

	it.skipIf(process.platform === "win32")(
		"blocks symlink escapes out of the workspace",
		() => {
			const linkRoot = mkdtempSync(join(tmpdir(), "rendering-guard-link-"));
			symlinkSync(join(outside, "secret.txt"), join(linkRoot, "link.txt"));
			expect(
				workspaceGuardViolation(
					"read",
					{ path: join(linkRoot, "link.txt") },
					linkRoot,
				),
			).toBeTruthy();
		},
	);

	it("keeps browser navigation on local workspace files, loopback and about:blank", () => {
		expect(
			workspaceGuardViolation(
				"mcp__playwright__browser_navigate",
				{ url: pathToFileURL(join(cwd, "dist", "index.html")).href },
				cwd,
				options,
			),
		).toBeUndefined();
		expect(
			workspaceGuardViolation(
				"mcp__playwright__browser_navigate",
				{ url: pathToFileURL(join(outside, "secret.txt")).href },
				cwd,
				options,
			),
		).toBeTruthy();
		expect(
			workspaceGuardViolation(
				"mcp__playwright__browser_navigate",
				{ url: "http://127.0.0.1:8787/api/preview/run/index.html" },
				cwd,
				options,
			),
		).toBeUndefined();
		expect(
			workspaceGuardViolation(
				"mcp__playwright__browser_navigate",
				{ url: "http://[::1]:8787/api/preview/run/index.html" },
				cwd,
				options,
			),
		).toBeUndefined();
		expect(
			workspaceGuardViolation(
				"mcp__playwright__browser_navigate",
				{ url: "https://example.com" },
				cwd,
				options,
			),
		).toBeTruthy();
		expect(
			workspaceGuardViolation(
				"mcp__playwright__browser_navigate",
				{ url: "about:blank" },
				cwd,
				options,
			),
		).toBeUndefined();
	});
});
