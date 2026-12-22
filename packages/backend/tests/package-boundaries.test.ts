import { afterEach, describe, expect, it } from "bun:test";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import * as contracts from "../src/contracts.ts";
import { workspaceConfig, workspaceRoot } from "../src/workspace-root.ts";

const initialCwd = process.env.INIT_CWD;
afterEach(() => {
	if (initialCwd === undefined) delete process.env.INIT_CWD;
	else process.env.INIT_CWD = initialCwd;
});

describe("backend package boundaries", () => {
	it("exposes only the browser-safe task schema and knowledge kinds at runtime", () => {
		expect(Object.keys(contracts)).toEqual([
			"KNOWLEDGE_KINDS",
			"taskOptionsSchema",
		]);
		expect(contracts.KNOWLEDGE_KINDS).toEqual([
			"clause",
			"component",
			"example",
			"general",
		]);
		expect(contracts.taskOptionsSchema.parse({})).toEqual({});
		expect(
			contracts.taskOptionsSchema.safeParse({ unexpected: true }).success,
		).toBe(false);
	});

	it("locates shared workspace assets independently of the package cwd", () => {
		const root = workspaceRoot();
		for (const name of [
			"rendering.config.ts",
			"AGENTS.md",
			"config",
			"config/workflows",
			"config/skills",
			"config/design-systems",
			"config/design-templates",
		])
			expect(existsSync(join(root, name)), name).toBe(true);
		expect(workspaceConfig()).toEqual({ cwd: root, root });
	});

	it("keeps explicit config paths relative to the package-manager caller without changing resource ownership", () => {
		process.env.INIT_CWD = resolve("/tmp/rendering-caller");
		expect(workspaceConfig("custom.config.ts")).toEqual({
			cwd: workspaceRoot(),
			root: workspaceRoot(),
			configFile: resolve("/tmp/rendering-caller/custom.config.ts"),
		});
		delete process.env.INIT_CWD;
		expect(workspaceConfig("custom.config.ts").configFile).toBe(
			resolve(process.cwd(), "custom.config.ts"),
		);
	});
});
