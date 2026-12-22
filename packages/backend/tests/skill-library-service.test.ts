import { afterEach, describe, expect, it, vi } from "bun:test";
import {
	mkdir,
	mkdtemp,
	readFile,
	rm,
	stat,
	symlink,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
	InstallOptions,
	InstallResult,
	RemoveOptions,
	SkillSource,
} from "skills";
import * as skillsSdk from "skills";
import type { ExpertConfig } from "../src/core/config/expert-config.ts";
import {
	MANAGED_SKILL_DIR,
	PRODUCT_DIRS,
} from "../src/core/config/product-dirs.ts";
import type { RenderingConfig } from "../src/core/config/spec.ts";
import { loadSkillRoots } from "../src/core/skills/skill-registry.ts";
import type { Rendering } from "../src/services/rendering-service.ts";
import {
	createSkillLibraryService,
	type SkillLibraryFetch,
} from "../src/services/skill-library-service.ts";
import type { SkillLibraryService } from "../src/services/skill-library-types.ts";

const directories: string[] = [];
const services: SkillLibraryService[] = [];

afterEach(async () => {
	await Promise.all(services.splice(0).map((service) => service.close()));
	await Promise.all(
		directories
			.splice(0)
			.map((path) => rm(path, { recursive: true, force: true })),
	);
});

async function temporary() {
	const path = await mkdtemp(join(tmpdir(), "rendering-library-test-"));
	directories.push(path);
	return path;
}

function skillText(name: string) {
	return `---\nname: ${name}\ndescription: ${name} description\n---\n\n# ${name}\nReviewed instructions, not executable code.\n`;
}

async function writeSkill(directory: string, name: string) {
	await mkdir(directory, { recursive: true });
	await writeFile(join(directory, "SKILL.md"), skillText(name));
}

async function writeLock(root: string, names: readonly string[]) {
	await writeFile(
		join(root, "skills-lock.json"),
		JSON.stringify({
			version: 2,
			skills: Object.fromEntries(
				names.map((name) => [
					name,
					{
						source: "acme/skills",
						sourceType: "github",
						skillPath: `${name}/SKILL.md`,
						computedHash: "test",
					},
				]),
			),
		}),
	);
}

async function fixture(names = ["fresh-skill"], ttl?: number, offline = false) {
	const root = await temporary();
	let config = {
		rootDir: root,
		skillRoots: [
			join(root, PRODUCT_DIRS.builtinSkills),
			join(root, MANAGED_SKILL_DIR),
		],
		experts: [] as ExpertConfig[],
	} as unknown as RenderingConfig;
	let snapshot = await loadSkillRoots(config.skillRoots);
	const rendering = {
		configuration: () => config,
		configure: vi.fn(async (next: RenderingConfig) => {
			snapshot = await loadSkillRoots(next.skillRoots);
			config = next;
		}),
		get skills() {
			return snapshot;
		},
		activeRuns: vi.fn(() => []),
	} as unknown as Rendering;
	const source: SkillSource = {
		source: {
			input: "acme/skills",
			type: "github",
			url: "https://github.com/acme/skills",
			commit: "abc123",
		},
		skills: names.map((name) => ({
			name,
			description: `${name} description`,
			path: `skills/${name}`,
		})),
		dispose: vi.fn(async () => undefined),
	};
	const failNames = new Set<string>();
	const install = vi.fn(
		async (
			handle: string | SkillSource,
			options: InstallOptions = {},
		): Promise<InstallResult> => {
			if (typeof handle === "string")
				throw new Error("Expected a reviewed SkillSource");
			const cwd = options.cwd ?? "";
			const installed: InstallResult["installed"][number][] = [];
			const failed: InstallResult["failed"][number][] = [];
			const selected = handle.skills.filter((skill) =>
				options.skills?.includes(skill.name),
			);
			for (const skill of selected) {
				if (cwd === root && failNames.has(skill.name)) {
					failed.push({
						skill: skill.name,
						agent: "universal",
						code: "SKILLS_INSTALL_FAILED",
						message: "disk write failed",
					});
					continue;
				}
				const path = join(cwd, ".agents", "skills", skill.name);
				await writeSkill(path, skill.name);
				installed.push({
					skill: skill.name,
					agent: "universal",
					scope: "project",
					mode: "copy",
					path,
				});
			}
			if (options.lockfile) {
				const previous = await readFile(join(cwd, "skills-lock.json"), "utf8")
					.then(JSON.parse)
					.catch(() => ({ skills: {} }));
				await writeLock(cwd, [
					...Object.keys(previous.skills),
					...installed.map((item) => item.skill),
				]);
			}
			return { source: handle.source, installed, skipped: [], failed };
		},
	);
	const sdk = {
		resolveSource: vi.fn(async () => source),
		installSkills: install,
		listSkills: vi.fn(async () => ({
			skills: [],
			lockFiles: { project: "", global: "" },
		})),
		removeSkills: vi.fn(
			async (selected: readonly string[], _options: RemoveOptions = {}) => {
				for (const name of selected)
					await rm(join(root, ".agents", "skills", name), {
						recursive: true,
						force: true,
					});
				const lock = JSON.parse(
					await readFile(join(root, "skills-lock.json"), "utf8"),
				);
				for (const name of selected) delete lock.skills[name];
				await writeFile(join(root, "skills-lock.json"), JSON.stringify(lock));
				return { removed: selected, failed: [], notFound: [] };
			},
		),
		getSupportedAgents: skillsSdk.getSupportedAgents,
	};
	const requestFetch = vi.fn<SkillLibraryFetch>();
	const service = createSkillLibraryService(rendering, {
		sdk,
		fetch: requestFetch,
		offline,
		...(ttl === undefined ? {} : { sourceTtlMs: ttl }),
	});
	services.push(service);
	return { root, rendering, source, sdk, failNames, requestFetch, service };
}

describe("skill library search", () => {
	it("uses the official JSON endpoint and distinguishes actual empty results from failures", async () => {
		const { service, requestFetch } = await fixture();
		requestFetch.mockResolvedValueOnce(
			Response.json({
				skills: [
					{
						id: "acme/skills/fresh-skill",
						name: "fresh-skill",
						source: "acme/skills",
						installs: 12,
					},
				],
			}),
		);
		const result = await service.search(" interface design ");
		expect(String(requestFetch.mock.calls[0]?.[0])).toBe(
			"https://skills.sh/api/search?q=interface+design",
		);
		expect(result).toEqual({
			query: "interface design",
			skills: [
				{
					name: "fresh-skill",
					slug: "acme/skills/fresh-skill",
					source: "acme/skills",
					installs: 12,
					url: "https://skills.sh/acme/skills/fresh-skill",
				},
			],
		});
		requestFetch.mockResolvedValueOnce(Response.json({ skills: [] }));
		await expect(service.search("nothing")).resolves.toEqual({
			query: "nothing",
			skills: [],
		});
		requestFetch.mockRejectedValueOnce(new Error("network unavailable"));
		await expect(service.search("design")).rejects.toMatchObject({
			status: 502,
			code: "SEARCH_UNAVAILABLE",
		});
		requestFetch.mockResolvedValueOnce(new Response("", { status: 503 }));
		await expect(service.search("design")).rejects.toMatchObject({
			status: 502,
			code: "SEARCH_UNAVAILABLE",
		});
		requestFetch.mockResolvedValueOnce(Response.json({ unexpected: [] }));
		await expect(service.search("design")).rejects.toMatchObject({
			code: "INVALID_SEARCH_RESPONSE",
		});
		await expect(service.search("a")).rejects.toMatchObject({ status: 400 });
	});

	it("fails fast with an explicit offline error instead of touching the network in intranet mode", async () => {
		const { service, requestFetch, sdk } = await fixture(
			["fresh-skill"],
			undefined,
			true,
		);
		await expect(service.search("interface design")).rejects.toMatchObject({
			status: 503,
			code: "OFFLINE_MARKET",
		});
		await expect(service.resolve("acme/skills")).rejects.toMatchObject({
			status: 503,
			code: "OFFLINE_MARKET",
		});
		expect(requestFetch).not.toHaveBeenCalled();
		expect(sdk.resolveSource).not.toHaveBeenCalled();
	});
});

describe("skill source review lifecycle", () => {
	it("reviews the exact cached source without installing into the project and disposes once", async () => {
		const { service, root, source, sdk } = await fixture();
		const review = await service.resolve("acme/skills");
		expect(review).toMatchObject({
			source: "acme/skills",
			type: "github",
			commit: "abc123",
			skills: [
				{
					name: "fresh-skill",
					description: "fresh-skill description",
					readme: skillText("fresh-skill"),
				},
			],
		});
		expect((await service.list()).skills).toEqual([]);
		await expect(
			stat(join(root, ".agents", "skills", "fresh-skill")),
		).rejects.toMatchObject({
			code: "ENOENT",
		});
		const previewRoot = sdk.installSkills.mock.calls[0]?.[1]?.cwd ?? "";
		await service.close();
		await service.close();
		expect(source.dispose).toHaveBeenCalledTimes(1);
		await expect(stat(previewRoot)).rejects.toMatchObject({ code: "ENOENT" });
		await expect(service.list()).rejects.toMatchObject({
			code: "LIBRARY_CLOSED",
		});
	});

	it("expires temporary sources and refuses unreviewed, local, credential-bearing and empty selections", async () => {
		const { service, sdk, source } = await fixture(["fresh-skill"], 15);
		for (const input of [
			"/etc",
			"file:///tmp/repo",
			"https://user:password@github.com/acme/skills",
			"http://github.com/acme/skills",
		])
			await expect(service.resolve(input)).rejects.toMatchObject({
				status: 400,
				code: "INVALID_SOURCE",
			});
		expect(sdk.resolveSource).not.toHaveBeenCalled();
		const review = await service.resolve("https://github.com/acme/skills");
		await new Promise((resolve) => setTimeout(resolve, 35));
		await expect(
			service.install({ sourceId: review.sourceId, names: ["fresh-skill"] }),
		).rejects.toMatchObject({ status: 410, code: "SOURCE_EXPIRED" });
		expect(source.dispose).toHaveBeenCalledTimes(1);
		await expect(
			service.install({ sourceId: review.sourceId, names: [] }),
		).rejects.toMatchObject({
			status: 400,
		});
	});

	it("reports duplicate or unsupported source skills as blocked rather than silently choosing them", async () => {
		const { service, source } = await fixture(["fresh-skill"]);
		Object.assign(source, {
			skills: [
				{
					name: "fresh-skill",
					description: "duplicate",
					path: "a",
					duplicates: ["b"],
				},
			],
		});
		const review = await service.resolve("acme/skills");
		expect(review.duplicates).toEqual([
			{ name: "fresh-skill", paths: ["a", "b"] },
		]);
		expect(review.skills[0]?.conflict).toContain("重复");
		await expect(
			service.install({ sourceId: review.sourceId, names: ["fresh-skill"] }),
		).rejects.toMatchObject({ status: 409, code: "SKILL_CONFLICT" });
	});
});

describe("project installation and inventory", () => {
	it("installs only reviewed names, keeps existing locks and refreshes the next run snapshot", async () => {
		const { service, rendering, sdk, root } = await fixture([
			"fresh-skill",
			"another-skill",
		]);
		await writeSkill(
			join(root, PRODUCT_DIRS.builtinSkills, "built-in"),
			"built-in",
		);
		await writeSkill(
			join(root, ".agents", "skills", "existing-market"),
			"existing-market",
		);
		await writeLock(root, ["existing-market"]);
		await rendering.configure(rendering.configuration());
		const oldSnapshot = rendering.skills;
		const review = await service.resolve("acme/skills");
		await expect(
			service.install({ sourceId: review.sourceId, names: ["not-in-source"] }),
		).rejects.toMatchObject({ code: "UNKNOWN_SKILL" });
		const result = await service.install({
			sourceId: review.sourceId,
			names: ["fresh-skill"],
		});
		expect(result.installed).toEqual(["fresh-skill"]);
		expect(
			result.skills.find((skill) => skill.name === "built-in"),
		).toMatchObject({
			origin: "builtin",
			removable: false,
		});
		expect(
			result.skills.find((skill) => skill.name === "fresh-skill"),
		).toMatchObject({
			origin: "marketplace",
			source: "acme/skills",
			removable: true,
		});
		expect(rendering.skills.map((skill) => skill.meta.name)).toContain(
			"fresh-skill",
		);
		expect(oldSnapshot.map((skill) => skill.meta.name)).not.toContain(
			"fresh-skill",
		);
		const finalOptions = sdk.installSkills.mock.calls.at(-1)?.[1];
		expect(finalOptions).toMatchObject({
			cwd: root,
			scope: "project",
			agents: ["universal"],
			mode: "copy",
			lockfile: true,
			telemetry: false,
			duplicates: "error",
			symlinks: "reject",
		});
		const lock = JSON.parse(
			await readFile(join(root, "skills-lock.json"), "utf8"),
		);
		expect(Object.keys(lock.skills).sort()).toEqual([
			"existing-market",
			"fresh-skill",
		]);
		await expect(
			stat(join(root, ".agents", "skills", "another-skill")),
		).rejects.toMatchObject({
			code: "ENOENT",
		});
	});

	it("never replaces builtins, local skills, empty user folders or stale lock registrations", async () => {
		const { service, sdk, root } = await fixture([
			"built-in",
			"local-skill",
			"empty-folder",
			"locked-only",
		]);
		await writeSkill(
			join(root, PRODUCT_DIRS.builtinSkills, "built-in"),
			"built-in",
		);
		await writeSkill(
			join(root, ".agents", "skills", "local-skill"),
			"local-skill",
		);
		await mkdir(join(root, ".agents", "skills", "empty-folder"));
		await writeLock(root, ["locked-only"]);
		const review = await service.resolve("acme/skills");
		for (const name of [
			"built-in",
			"local-skill",
			"empty-folder",
			"locked-only",
		])
			await expect(
				service.install({ sourceId: review.sourceId, names: [name] }),
			).rejects.toMatchObject({ status: 409, code: "SKILL_CONFLICT" });
		expect(
			sdk.installSkills.mock.calls.every((call) => call[1]?.cwd !== root),
		).toBe(true);
		expect(
			await readFile(
				join(root, PRODUCT_DIRS.builtinSkills, "built-in", "SKILL.md"),
				"utf8",
			),
		).toBe(skillText("built-in"));
	});

	it("rechecks conflicts after review and serializes concurrent installs", async () => {
		const { service, root } = await fixture(["fresh-skill"]);
		const review = await service.resolve("acme/skills");
		const results = await Promise.allSettled([
			service.install({ sourceId: review.sourceId, names: ["fresh-skill"] }),
			service.install({ sourceId: review.sourceId, names: ["fresh-skill"] }),
		]);
		expect(results.map((result) => result.status).sort()).toEqual([
			"fulfilled",
			"rejected",
		]);
		expect(
			(
				results.find(
					(result) => result.status === "rejected",
				) as PromiseRejectedResult
			).reason,
		).toMatchObject({ code: "SKILL_CONFLICT" });
		expect(
			await readFile(
				join(root, ".agents", "skills", "fresh-skill", "SKILL.md"),
				"utf8",
			),
		).toBe(skillText("fresh-skill"));
	});

	it("reports partial SDK writes and refreshes actual installed skills", async () => {
		const { service, failNames, rendering } = await fixture([
			"fresh-skill",
			"failed-skill",
		]);
		const review = await service.resolve("acme/skills");
		failNames.add("failed-skill");
		await expect(
			service.install({
				sourceId: review.sourceId,
				names: ["fresh-skill", "failed-skill"],
			}),
		).rejects.toMatchObject({
			status: 500,
			code: "INSTALL_INCOMPLETE",
			details: {
				installed: ["fresh-skill"],
				failed: [{ skill: "failed-skill" }],
			},
		});
		expect(rendering.skills.map((skill) => skill.meta.name)).toEqual([
			"fresh-skill",
		]);
	});

	it("rejects malformed lock files and symlinked project storage before any project write", async () => {
		const { service, root, sdk } = await fixture();
		await writeFile(join(root, "skills-lock.json"), "{broken");
		await expect(service.list()).rejects.toMatchObject({
			status: 409,
			code: "INVALID_SKILLS_LOCK",
		});
		await rm(join(root, "skills-lock.json"));
		const external = await temporary();
		await symlink(
			external,
			join(root, ".agents"),
			process.platform === "win32" ? "junction" : "dir",
		);
		await expect(service.resolve("acme/skills")).rejects.toMatchObject({
			code: "UNSAFE_PROJECT_PATH",
		});
		expect(sdk.resolveSource).not.toHaveBeenCalled();
	});
});

describe("managed removal", () => {
	it("blocks builtins, untracked user skills, expert references and active runs", async () => {
		const { service, rendering, root, sdk } = await fixture();
		await writeSkill(
			join(root, PRODUCT_DIRS.builtinSkills, "built-in"),
			"built-in",
		);
		await writeSkill(
			join(root, ".agents", "skills", "user-skill"),
			"user-skill",
		);
		await writeSkill(
			join(root, ".agents", "skills", "market-skill"),
			"market-skill",
		);
		await writeLock(root, ["market-skill"]);
		const expert = {
			id: "designer",
			title: "Designer",
			brief: "Design",
			skills: ["market-skill"],
			mcp: [],
		};
		await rendering.configure({
			...rendering.configuration(),
			experts: [expert],
		});
		expect(
			(await service.list()).skills.find(
				(skill) => skill.name === "market-skill",
			)?.referencedBy,
		).toEqual([{ id: "designer", label: "Designer" }]);
		for (const name of ["built-in", "user-skill", "market-skill"])
			await expect(service.remove({ name })).rejects.toMatchObject({
				status: 409,
				code: "REMOVE_BLOCKED",
			});
		await rendering.configure({ ...rendering.configuration(), experts: [] });
		vi.mocked(rendering.activeRuns).mockReturnValue([
			{
				id: "running",
				project: "demo",
				userId: "default",
				status: "running",
				cancelRequested: false,
			},
		]);
		await expect(
			service.remove({ name: "market-skill" }),
		).rejects.toMatchObject({
			code: "REMOVE_BLOCKED",
		});
		await expect(service.remove({ name: "*" })).rejects.toMatchObject({
			status: 400,
		});
		expect(sdk.removeSkills).not.toHaveBeenCalled();
	});

	it("removes the real managed directory and lock entry, then reloads the registry", async () => {
		const { service, rendering, root, sdk } = await fixture();
		const review = await service.resolve("acme/skills");
		await service.install({
			sourceId: review.sourceId,
			names: ["fresh-skill"],
		});
		await expect(
			service.remove({ name: "fresh-skill" }),
		).resolves.toMatchObject({
			removed: ["fresh-skill"],
			skills: [],
		});
		expect(rendering.skills).toEqual([]);
		await expect(
			stat(join(root, ".agents", "skills", "fresh-skill")),
		).rejects.toMatchObject({
			code: "ENOENT",
		});
		expect(
			JSON.parse(await readFile(join(root, "skills-lock.json"), "utf8")).skills,
		).toEqual({});
		const agents = sdk.removeSkills.mock.calls[0]?.[1]?.agents ?? [];
		expect(agents.length).toBeGreaterThan(0);
		expect(
			agents.every(
				(id) =>
					skillsSdk.getSupportedAgents().find((agent) => agent.id === id)
						?.projectSkillsDir === ".agents/skills",
			),
		).toBe(true);
	});

	it("does not claim success when SDK reports removed but leaves the shared directory", async () => {
		const { service, sdk } = await fixture();
		const review = await service.resolve("acme/skills");
		await service.install({
			sourceId: review.sourceId,
			names: ["fresh-skill"],
		});
		sdk.removeSkills.mockImplementationOnce(async () => ({
			removed: ["fresh-skill"],
			failed: [],
			notFound: [],
		}));
		await expect(service.remove({ name: "fresh-skill" })).rejects.toMatchObject(
			{
				code: "REMOVE_INCOMPLETE",
				details: { removed: [] },
			},
		);
		expect((await service.list()).skills.map((skill) => skill.name)).toContain(
			"fresh-skill",
		);
	});
});

describe("published skills SDK smoke test", () => {
	it("resolves, copies, lists and removes a local fixture without running scripts", async () => {
		const sourceRoot = await temporary();
		const targetRoot = await temporary();
		await writeSkill(join(sourceRoot, "smoke-skill"), "smoke-skill");
		await mkdir(join(sourceRoot, "smoke-skill", "scripts"));
		const sentinel = join(targetRoot, "must-not-exist");
		await writeFile(
			join(sourceRoot, "smoke-skill", "scripts", "install.sh"),
			`touch '${sentinel}'\n`,
		);
		const handle = await skillsSdk.resolveSource(sourceRoot);
		try {
			expect(skillsSdk.version).toBe("1.10.1");
			expect(handle.skills.map((skill) => skill.name)).toEqual(["smoke-skill"]);
			const installed = await skillsSdk.installSkills(handle, {
				cwd: targetRoot,
				scope: "project",
				agents: ["universal"],
				mode: "copy",
				telemetry: false,
				duplicates: "error",
				symlinks: "reject",
				lockfile: true,
			});
			expect(installed.failed).toEqual([]);
			expect(
				(
					await skillsSdk.listSkills({
						cwd: targetRoot,
						scope: "project",
						agents: ["universal"],
					})
				).skills.map((skill) => skill.name),
			).toEqual(["smoke-skill"]);
			expect(
				JSON.parse(await readFile(join(targetRoot, "skills-lock.json"), "utf8"))
					.skills["smoke-skill"].sourceType,
			).toBe("local");
			const agents = skillsSdk
				.getSupportedAgents()
				.filter((agent) => agent.projectSkillsDir === ".agents/skills")
				.map((agent) => agent.id);
			const removed = await skillsSdk.removeSkills(["smoke-skill"], {
				cwd: targetRoot,
				scope: "project",
				agents,
				lockfile: true,
				telemetry: false,
			});
			expect(removed.failed).toEqual([]);
			await expect(
				stat(join(targetRoot, ".agents", "skills", "smoke-skill")),
			).rejects.toMatchObject({ code: "ENOENT" });
			await expect(stat(sentinel)).rejects.toMatchObject({ code: "ENOENT" });
		} finally {
			await handle.dispose();
		}
	});
});
