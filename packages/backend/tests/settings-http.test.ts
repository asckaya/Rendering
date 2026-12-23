import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../src/config.ts";
import type { FileConfig } from "../src/core/config/config-schema.ts";
import { serve } from "../src/modes/http/index.ts";
import type { SettingsSnapshot } from "../src/services/settings-types.ts";

let root: string;
let server: Awaited<ReturnType<typeof serve>>;
const values: Partial<FileConfig> = {
	models: [
		{
			alias: "test",
			provider: "test",
			baseUrl: "http://127.0.0.1:1/v1",
			api: "openai-completions",
			modelId: "test",
		},
	],
	experts: [
		{
			id: "designer",
			title: "设计师",
			brief: "界面设计",
			skills: [],
			mcp: [],
			model: "test",
		},
	],
	template: "sample",
};
beforeEach(async () => {
	root = await mkdtemp(join(tmpdir(), "wb-settings-"));
	for (const dir of [
		"config/design-systems/eastern",
		"config/design-templates/sample",
		"config/workflows",
	])
		await mkdir(join(root, dir), { recursive: true });
	await writeFile(
		join(root, "config/workflows/page.yaml"),
		"id: page\ntitle: 页面\nsteps:\n  - id: deliver\n    title: 交付\n    kind: deliver\n",
	);
	const config = await loadConfig({ cwd: root, root, values });
	server = await serve({ config, port: 0 });
});
afterEach(async () => {
	await server.close();
	await rm(root, { recursive: true, force: true });
});
async function snapshot() {
	const response = await fetch(`${server.url}/settings`, {
		headers: { Authorization: `Bearer ${server.token}` },
	});
	expect(response.status).toBe(200);
	return response.json() as Promise<SettingsSnapshot>;
}
async function save(body: unknown) {
	return fetch(`${server.url}/settings`, {
		method: "POST",
		headers: {
			Authorization: `Bearer ${server.token}`,
			"Content-Type": "application/json",
		},
		body: JSON.stringify(body),
	});
}
describe("expert role contracts", () => {
	it("reads, replaces and clears one expert's AGENTS.md", async () => {
		const auth = { Authorization: `Bearer ${server.token}` };
		const url = `${server.url}/experts/designer/instructions`;

		expect((await fetch(url, { headers: auth })).status).toBe(200);
		const saved = await fetch(url, {
			method: "PUT",
			headers: { ...auth, "Content-Type": "application/json" },
			body: JSON.stringify({ text: "# 设计师\n负责界面。" }),
		});
		expect(saved.status).toBe(200);
		expect(
			await readFile(join(root, "config/experts/designer/AGENTS.md"), "utf8"),
		).toContain("负责界面");

		const experts = await fetch(`${server.url}/experts`, { headers: auth });
		const body = (await experts.json()) as {
			experts: { id: string; instructions: string | null }[];
		};
		expect(
			body.experts.find((expert) => expert.id === "designer")?.instructions,
		).toContain("负责界面");

		expect((await fetch(url, { method: "DELETE", headers: auth })).status).toBe(
			200,
		);
		expect((await fetch(url, { headers: auth })).status).toBe(200);
	});

	it("refuses an expert that does not exist and an untokened write", async () => {
		const missing = await fetch(`${server.url}/experts/nobody/instructions`, {
			headers: { Authorization: `Bearer ${server.token}` },
		});
		expect(missing.status).toBe(404);

		const untokened = await fetch(
			`${server.url}/experts/designer/instructions`,
			{
				method: "PUT",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ text: "x" }),
			},
		);
		expect(untokened.status).toBe(401);
	});
});

describe("client configuration", () => {
	it("lists only the local tools available to page experts", async () => {
		const { catalog } = await snapshot();
		expect(catalog.tools.map(({ id }) => id).sort()).toEqual([
			"append",
			"diagnose",
			"edit",
			"format_html",
			"grep",
			"import_asset",
			"ls",
			"read",
			"text",
			"write",
		]);
	});

	it("expert CRUD persists and any explicit reference in a flow protects removal", async () => {
		await writeFile(
			join(root, "config/workflows/alternative.yaml"),
			"id: alternative\ntitle: 备用团队\nsteps:\n  - id: design\n    title: 设计\n    kind: agent\n    role: designer\n",
		);
		const initial = await snapshot();
		expect(initial.catalog.expertReferences).toContainEqual({
			expertId: "designer",
			workflowId: "alternative",
			workflowTitle: "备用团队",
		});
		const member = {
			id: "additional",
			title: "附加专家",
			brief: "协助检查布局",
			skills: [],
			mcp: [],
		};
		expect(
			(
				await save({
					revision: initial.revision,
					settings: {
						...initial.settings,
						experts: [...(initial.settings.experts ?? []), member],
					},
				})
			).status,
		).toBe(200);
		const added = await snapshot();
		expect(added.settings.experts).toContainEqual(member);
		expect(
			(
				await save({
					revision: added.revision,
					settings: {
						...added.settings,
						experts: added.settings.experts?.map((expert) =>
							expert.id === member.id
								? { ...expert, title: "布局顾问" }
								: expert,
						),
					},
				})
			).status,
		).toBe(200);
		const edited = await snapshot();
		expect(
			edited.settings.experts?.find((expert) => expert.id === member.id)?.title,
		).toBe("布局顾问");
		const blocked = await save({
			revision: edited.revision,
			settings: {
				...edited.settings,
				experts: edited.settings.experts?.filter(
					(expert) => expert.id !== "designer",
				),
			},
		});
		expect(blocked.status).toBe(400);
		expect(await blocked.text()).toContain("备用团队");
		expect((await snapshot()).revision).toBe(edited.revision);
		expect(
			(
				await save({
					revision: edited.revision,
					settings: {
						...edited.settings,
						experts: edited.settings.experts?.filter(
							(expert) => expert.id !== member.id,
						),
					},
				})
			).status,
		).toBe(200);
		const removed = await snapshot();
		expect(removed.settings.experts?.map((expert) => expert.id)).toEqual([
			"designer",
		]);
		const reloaded = await loadConfig({ cwd: root, root, values });
		expect(reloaded.experts.map((expert) => expert.id)).toEqual(["designer"]);
	});
	it("validates the experts and skills actually submitted, and a bad edit never overwrites saved settings", async () => {
		const initial = await snapshot();
		const expert = initial.settings.experts?.[0];
		if (!expert) throw new Error("测试专家缺失");
		for (const experts of [
			[expert, expert],
			[{ ...expert, skills: ["missing-skill"] }],
			[{ ...expert, designTools: ["opendesign"] }],
		]) {
			expect(
				(
					await save({
						revision: initial.revision,
						settings: { ...initial.settings, experts },
					})
				).status,
			).toBe(400);
			expect((await snapshot()).revision).toBe(initial.revision);
		}
		await writeFile(
			join(root, "config/workflows/page.yaml"),
			"id: page\ntitle: 页面\nsteps:\n  - id: implement\n    title: 实现\n    kind: agent\n    role: designer\n",
		);
		expect(
			(
				await save({
					revision: initial.revision,
					settings: { ...initial.settings, experts: [] },
				})
			).status,
		).toBe(400);
	});
	it("binds a real random port and requires auth for reads and writes", async () => {
		expect(server.url.endsWith(":0")).toBe(false);
		expect((await fetch(`${server.url}/settings`)).status).toBe(401);
		expect(
			(await fetch(`${server.url}/settings`, { method: "POST", body: "{}" }))
				.status,
		).toBe(401);
	});
	it("saved configuration takes effect, and reopening keeps changes and deliberately cleared options", async () => {
		const initial = await snapshot();
		const settings = {
			...initial.settings,
			timeoutMs: 120000,
			maxRepairRounds: 3,
			template: undefined,
			themeMode: "dark",
			thinkingLevel: "high",
			models: initial.settings.models?.map((model) => ({
				...model,
				input: ["text", "image"],
			})),
		};
		const response = await save({ revision: initial.revision, settings });
		expect(response.status).toBe(200);
		const updated = await snapshot();
		expect(updated.settings.timeoutMs).toBe(120000);
		expect(updated.settings.maxRepairRounds).toBe(3);
		expect(updated.settings.template).toBeUndefined();
		expect(updated.settings.models?.[0]?.input).toEqual(["text", "image"]);
		const reloaded = await loadConfig({ cwd: root, root, values });
		expect(reloaded.timeoutMs).toBe(120000);
		expect(reloaded.thinkingLevel).toBe("high");
		expect(reloaded.template).toBeUndefined();
		expect(reloaded.models?.[0]?.input).toEqual(["text", "image"]);
		const registry = JSON.parse(
			await readFile(join(root, ".pi/agent/models.json"), "utf8"),
		);
		expect(registry.providers.test.models[0].input).toEqual(["text", "image"]);
		expect(
			JSON.parse(await readFile(join(root, ".rendering/settings.json"), "utf8"))
				.template,
		).toBeNull();
	});
	it("invalid configuration and stale edits never overwrite saved settings", async () => {
		const initial = await snapshot();
		expect(
			(
				await save({
					revision: initial.revision,
					settings: { ...initial.settings, maxRepairRounds: 99 },
				})
			).status,
		).toBe(400);
		expect((await snapshot()).revision).toBe(initial.revision);
		expect(
			(
				await save({
					revision: initial.revision,
					settings: { ...initial.settings, maxRepairRounds: 1 },
				})
			).status,
		).toBe(200);
		expect(
			(await save({ revision: initial.revision, settings: initial.settings }))
				.status,
		).toBe(409);
		expect((await snapshot()).settings.maxRepairRounds).toBe(1);
	});
	it("credentials save separately and settings responses never return keys", async () => {
		const key = "test-only-secret";
		const response = await fetch(`${server.url}/settings/credentials`, {
			method: "POST",
			headers: {
				Authorization: `Bearer ${server.token}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ provider: "test", key }),
		});
		expect(response.status).toBe(200);
		const current = await snapshot();
		expect(current.credentials).toContainEqual({
			provider: "test",
			configured: true,
		});
		expect(JSON.stringify(current)).not.toContain(key);
		expect(
			JSON.parse(await readFile(join(root, ".pi/agent/auth.json"), "utf8")).test
				.key,
		).toBe(key);
	});
});
