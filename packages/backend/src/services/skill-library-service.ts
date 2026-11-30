import { randomUUID } from "node:crypto";
import { lstat, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import type { SkillInfo, SkillSource } from "skills";
import * as skillsSdk from "skills";
import { z } from "zod";
import {
	MANAGED_SKILL_DIR,
	PRODUCT_DIRS,
} from "../core/config/product-dirs.ts";
import { loadSkills, parseSkill } from "../core/skills/skill-registry.ts";
import { redact } from "../utils/redact.ts";
import { createSerialQueue } from "../utils/serial.ts";
import type { Rendering } from "./rendering-service.ts";
import { createSkillAssistantService } from "./skill-assistant-service.ts";
import { createSkillContractService } from "./skill-contract-service.ts";
import {
	createSkillEvolutionService,
	SkillEvolutionError,
} from "./skill-evolution-service.ts";

export class LibraryError extends Error {
	readonly status: number;
	readonly code: string;
	readonly details?: Readonly<Record<string, unknown>>;

	constructor(
		status: number,
		code: string,
		message: string,
		details?: Record<string, unknown>,
	) {
		super(message);
		this.name = "LibraryError";
		this.status = status;
		this.code = code;
		if (details !== undefined) this.details = details;
	}
}

export interface LibraryInstalledSkill {
	readonly name: string;
	readonly description: string;
	readonly path: string;
	readonly source?: string;
	readonly origin: "builtin" | "marketplace" | "local";
	readonly removable: boolean;
	readonly removeBlockedReason?: string;
	readonly referencedBy: readonly {
		readonly id: string;
		readonly label: string;
	}[];
}

export interface LibrarySearchSkill {
	readonly name: string;
	readonly slug: string;
	readonly source: string;
	readonly installs: number;
	readonly url: string;
}

export interface LibraryResolvedSource {
	readonly sourceId: string;
	readonly source: string;
	readonly type: string;
	readonly url?: string;
	readonly commit?: string;
	readonly expiresAt: number;
	readonly skills: readonly {
		readonly name: string;
		readonly description: string;
		readonly path: string;
		/** Raw SKILL.md for review, never evaluated or executed. */
		readonly readme: string;
		readonly conflict?: string;
	}[];
	readonly duplicates: readonly {
		readonly name: string;
		readonly paths: readonly string[];
	}[];
}

export interface LibraryInstallRequest {
	readonly sourceId: string;
	readonly names: readonly string[];
}

export interface LibraryRemoveRequest {
	readonly name: string;
}

export interface LibraryListResponse {
	readonly skills: readonly LibraryInstalledSkill[];
}

export interface LibrarySearchResponse {
	readonly query: string;
	readonly skills: readonly LibrarySearchSkill[];
}

export interface LibraryInstallResponse extends LibraryListResponse {
	readonly installed: readonly string[];
}

export interface LibraryRemoveResponse extends LibraryListResponse {
	readonly removed: readonly string[];
}

export interface SkillLibraryService {
	evolve(
		action: string,
		input?: unknown,
		signal?: AbortSignal,
	): Promise<unknown>;
	list(): Promise<LibraryListResponse>;
	search(query: string): Promise<LibrarySearchResponse>;
	resolve(source: string): Promise<LibraryResolvedSource>;
	install(request: unknown): Promise<LibraryInstallResponse>;
	remove(request: unknown): Promise<LibraryRemoveResponse>;
	close(): Promise<void>;
}

/** Explicit seams for deterministic tests; production uses the published SDK and fetch. */
export interface SkillLibraryOptions {
	readonly sdk?: Pick<
		typeof skillsSdk,
		| "resolveSource"
		| "installSkills"
		| "listSkills"
		| "removeSkills"
		| "getSupportedAgents"
	>;
	readonly fetch?: typeof globalThis.fetch;
	readonly sourceTtlMs?: number;
}

const nameSchema = z
	.string()
	.min(1)
	.max(64)
	.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u);
const installSchema = z.object({
	sourceId: z.string().uuid(),
	names: z.array(nameSchema).min(1).max(50),
});
const removeSchema = z.object({ name: nameSchema });
const lockSchema = z.object({
	version: z.union([z.literal(1), z.literal(2)]),
	skills: z.record(
		z.string(),
		z
			.object({
				source: z.string().min(1),
				sourceType: z.enum([
					"github",
					"gitlab",
					"git",
					"local",
					"well-known",
					"download",
				]),
			})
			.passthrough(),
	),
});
const searchSchema = z.object({
	skills: z.array(
		z.object({
			id: z.string().min(1).max(512),
			name: z.string().min(1).max(256),
			source: z.string().min(1).max(2048),
			installs: z.number().finite().nonnegative(),
		}),
	),
});
const STRICT_INSTALL = {
	scope: "project",
	agents: ["universal"],
	mode: "copy",
	telemetry: false,
	duplicates: "error",
	symlinks: "reject",
} as const;

interface SourceSession {
	readonly handle: SkillSource;
	readonly directory: string;
	readonly review: LibraryResolvedSource;
	readonly blocked: ReadonlyMap<string, string>;
	readonly timer: ReturnType<typeof setTimeout>;
}

// HTTP and IPC instances in the same process must not race the SDK's replace-on-install behavior.
const installQueue = createSerialQueue();

export function createSkillLibraryService(
	rendering: Rendering,
	options: SkillLibraryOptions = {},
): SkillLibraryService {
	const sdk = options.sdk ?? skillsSdk;
	const requestFetch = options.fetch ?? globalThis.fetch;
	const root = resolve(rendering.configuration().rootDir);
	const managedRoot = join(root, MANAGED_SKILL_DIR);
	const evolution = createSkillEvolutionService(rendering);
	const contracts = createSkillContractService(rendering);
	const assistant = createSkillAssistantService(
		rendering,
		evolution,
		contracts,
	);
	const lockPath = join(root, "skills-lock.json");
	const sessions = new Map<string, SourceSession>();
	const controller = new AbortController();
	const cleanupErrors: unknown[] = [];
	const pending = new Set<Promise<unknown>>();
	let closing: Promise<void> | undefined;

	function assertOpen() {
		if (closing || controller.signal.aborted)
			throw new LibraryError(503, "LIBRARY_CLOSED", "技能库服务已关闭");
	}

	function track<T>(operation: () => Promise<T>): Promise<T> {
		try {
			assertOpen();
		} catch (error) {
			return Promise.reject(error);
		}
		const work = operation().catch((error: unknown) => {
			throw libraryError(error);
		});
		pending.add(work);
		void work.then(
			() => pending.delete(work),
			() => pending.delete(work),
		);
		return work;
	}

	function exclusive<T>(operation: () => Promise<T>): Promise<T> {
		return installQueue.run(root, operation);
	}

	async function assertProjectPaths() {
		for (const path of [join(root, ".agents"), managedRoot, lockPath]) {
			if ((await stat(path))?.isSymbolicLink())
				throw new LibraryError(
					409,
					"UNSAFE_PROJECT_PATH",
					`项目技能目录或锁文件不能是符号链接：${path}`,
				);
		}
	}

	async function readLock() {
		await assertProjectPaths();
		const content = await readFile(lockPath, "utf8").catch((error: unknown) => {
			if (missing(error)) return undefined;
			throw error;
		});
		if (content === undefined) return { version: 2 as const, skills: {} };
		try {
			return lockSchema.parse(JSON.parse(content));
		} catch {
			throw new LibraryError(
				409,
				"INVALID_SKILLS_LOCK",
				"skills-lock.json 无效；未修改任何技能",
			);
		}
	}

	async function inventory(): Promise<LibraryInstalledSkill[]> {
		const config = rendering.configuration();
		const lock = await readLock();
		const sdkList = await sdk.listSkills({
			cwd: root,
			scope: "project",
			agents: ["universal"],
		});
		const roots = [
			...new Set(
				[...config.skillRoots, managedRoot].map((path) => resolve(path)),
			),
		];
		const groups = await Promise.all(roots.map(loadSkills));
		const items = new Map<
			string,
			{ name: string; description: string; path: string }
		>();
		for (const skill of groups.flat()) {
			if (!items.has(skill.meta.name))
				items.set(skill.meta.name, {
					name: skill.meta.name,
					description: skill.meta.description,
					path: resolve(skill.dir),
				});
		}
		for (const item of sdkList.skills) {
			if (!items.has(item.name)) items.set(item.name, item);
		}
		const active = rendering.activeRuns().length > 0;
		return Promise.all(
			[...items.values()]
				.sort((a, b) => a.name.localeCompare(b.name))
				.map(async (item) => {
					const entry = lock.skills[item.name];
					const path = resolve(item.path);
					const builtin = within(join(root, PRODUCT_DIRS.builtinSkills), path);
					const managed = path === join(managedRoot, item.name);
					const marketplace =
						managed && entry !== undefined && entry.sourceType !== "local";
					const referencedBy = config.experts
						.filter((expert) => expert.skills.includes(item.name))
						.map((expert) => ({ id: expert.id, label: expert.title }));
					const reason = builtin
						? "内置技能不能卸载"
						: !marketplace
							? "仅可卸载项目锁文件登记的市场技能"
							: referencedBy.length > 0
								? "技能仍被专家引用，请先移除引用"
								: active
									? "请等待进行中的任务结束后卸载"
									: !nameSchema.safeParse(item.name).success ||
											(await stat(path))?.isSymbolicLink()
										? "技能路径或名称不适合由技能库管理"
										: undefined;
					return {
						name: item.name,
						description: item.description,
						path,
						...(entry === undefined ? {} : { source: entry.source }),
						origin: builtin ? "builtin" : marketplace ? "marketplace" : "local",
						removable: reason === undefined,
						...(reason === undefined ? {} : { removeBlockedReason: reason }),
						referencedBy,
					} satisfies LibraryInstalledSkill;
				}),
		);
	}

	async function conflict(
		name: string,
		installed: readonly LibraryInstalledSkill[],
	) {
		if (
			installed.some((skill) => skill.name === name) ||
			(await stat(join(managedRoot, name)))
		)
			return "已有同名技能或目录；不会覆盖现有内容";
		if ((await readLock()).skills[name] !== undefined)
			return "锁文件已有同名登记；请先检查已有安装";
		return undefined;
	}

	async function refresh() {
		const config = rendering.configuration();
		await rendering.configure({
			...config,
			skillRoots: config.skillRoots.some(
				(path) => resolve(path) === managedRoot,
			)
				? config.skillRoots
				: [...config.skillRoots, managedRoot],
		});
	}

	async function disposeSession(id: string) {
		const session = sessions.get(id);
		if (!session) return;
		sessions.delete(id);
		clearTimeout(session.timer);
		const results = await Promise.allSettled([
			session.handle.dispose(),
			rm(session.directory, { recursive: true, force: true }),
		]);
		const errors = results.filter((result) => result.status === "rejected");
		if (errors.length)
			throw new AggregateError(
				errors.map((result) => result.reason),
				"技能源清理失败",
			);
	}

	async function previewSkill(
		handle: SkillSource,
		skill: SkillInfo,
		directory: string,
		index: number,
	) {
		let blocked = nameSchema.safeParse(skill.name).success
			? undefined
			: "技能名不符合 Rendering 的命名规则";
		let readme = "";
		if (!blocked) {
			const previewRoot = join(directory, String(index));
			try {
				// SkillSource intentionally hides its clone path. Use only its public API to
				// materialize a review copy, without lock files, scripts or project writes.
				const result = await sdk.installSkills(handle, {
					...STRICT_INSTALL,
					cwd: previewRoot,
					skills: [skill.name],
					duplicates: "first",
					lockfile: false,
					signal: controller.signal,
				});
				if (
					result.failed.length ||
					result.skipped.length ||
					result.installed.length !== 1
				)
					throw new LibraryError(
						502,
						"SOURCE_REVIEW_FAILED",
						"无法读取技能审查副本",
						{ result },
					);
				const target = result.installed[0];
				if (
					!target ||
					resolve(target.path) !==
						join(previewRoot, MANAGED_SKILL_DIR, skill.name)
				)
					throw new LibraryError(
						502,
						"UNSAFE_SKILL_PATH",
						"技能安装目录与声明名称不一致",
					);
				const readmePath = join(target.path, "SKILL.md");
				if ((await lstat(readmePath)).size > 512 * 1024)
					throw new LibraryError(
						422,
						"SKILL_TOO_LARGE",
						"SKILL.md 超过 512 KiB，无法在客户端审查",
					);
				readme = await readFile(readmePath, "utf8");
				const parsed = parseSkill(readme, target.path);
				if (parsed.meta.name !== skill.name)
					throw new LibraryError(
						422,
						"INVALID_SKILL",
						"技能文件中的名称与来源声明不一致",
					);
			} catch (error) {
				if (controller.signal.aborted) throw error;
				blocked = libraryError(error).message;
			}
		}
		if (skill.duplicates?.length)
			blocked = "来源包含重复技能名，不能安装；请选择无歧义的来源";
		return { readme, blocked };
	}

	return {
		async evolve(action, input, signal) {
			if (action === "dispatch") return track(() => assistant.dispatch(input));
			if (action === "assist")
				return track(async () => {
					try {
						return await assistant.assist(
							input,
							signal
								? AbortSignal.any([controller.signal, signal])
								: controller.signal,
						);
					} catch (error) {
						if (error instanceof SkillEvolutionError)
							throw new LibraryError(
								error.status,
								"SKILL_UPDATE",
								error.message,
							);
						if (error instanceof z.ZodError)
							throw new LibraryError(
								502,
								"INVALID_ASSISTANT_RESULT",
								"系统生成的修改格式未通过检查，未应用任何变更",
							);
						throw error;
					}
				});
			return track(() =>
				exclusive(async () => {
					try {
						if (action === "apply") return await assistant.apply(input);
						if (action === "revert") return await assistant.revert(input);
						if (action === "contracts") return await contracts.catalog();
						if (action === "contract-evaluate")
							return await contracts.evaluate(input);
						if (action === "contract-activate")
							return await contracts.activate(input);
						if (action === "catalog") return await evolution.catalog();
						if (action === "impact") return await evolution.impact(input);
						if (action === "save") return await evolution.save(input);
						if (action === "match") return await evolution.match(input);
						throw new SkillEvolutionError("未知技能更新操作");
					} catch (error) {
						if (error instanceof SkillEvolutionError)
							throw new LibraryError(
								error.status,
								"SKILL_UPDATE",
								error.message,
							);
						if (error instanceof z.ZodError)
							throw new LibraryError(
								400,
								"INVALID_SKILL_UPDATE",
								error.issues.map((i) => i.message).join("；"),
							);
						throw error;
					}
				}),
			);
		},
		list: () => track(async () => ({ skills: await inventory() })),

		search: (input) =>
			track(async () => {
				const query = z.string().trim().min(2).max(200).safeParse(input);
				if (!query.success)
					throw new LibraryError(
						400,
						"INVALID_QUERY",
						"搜索词需要 2–200 个字符",
					);
				// Published src/find.ts uses this endpoint; search is not a public SDK export.
				// Unlike the CLI helper, errors must not masquerade as an empty result.
				const url = new URL("https://skills.sh/api/search");
				url.searchParams.set("q", query.data);
				let response: Response;
				try {
					response = await requestFetch(url, {
						signal: AbortSignal.any([
							controller.signal,
							AbortSignal.timeout(15_000),
						]),
						headers: { accept: "application/json" },
					});
				} catch (error) {
					throw new LibraryError(
						502,
						"SEARCH_UNAVAILABLE",
						`技能市场搜索失败：${message(error)}`,
					);
				}
				if (!response.ok)
					throw new LibraryError(
						502,
						"SEARCH_UNAVAILABLE",
						`技能市场搜索返回 HTTP ${response.status}`,
					);
				const data = searchSchema.safeParse(
					await response.json().catch(() => undefined),
				);
				if (!data.success)
					throw new LibraryError(
						502,
						"INVALID_SEARCH_RESPONSE",
						"技能市场返回了无效的搜索结果",
					);
				return {
					query: query.data,
					skills: data.data.skills.map((skill) => ({
						name: skill.name,
						slug: skill.id,
						source: skill.source,
						installs: skill.installs,
						url: `https://skills.sh/${skill.id.split("/").map(encodeURIComponent).join("/")}`,
					})),
				};
			}),

		resolve: (input) =>
			track(() =>
				exclusive(async () => {
					assertOpen();
					const source = sourceInput(input);
					if (sessions.size >= 8)
						throw new LibraryError(
							429,
							"TOO_MANY_SOURCES",
							"最多同时审查 8 个来源，请稍后重试",
						);
					const installed = await inventory();
					const handle = await sdk.resolveSource(source, {
						cwd: root,
						signal: controller.signal,
					});
					let directory: string | undefined;
					try {
						if (handle.skills.length > 200)
							throw new LibraryError(
								422,
								"TOO_MANY_SKILLS",
								"该来源超过 200 个技能，请提供具体技能的 GitHub 路径",
							);
						directory = await mkdtemp(
							join(tmpdir(), "rendering-skill-review-"),
						);
						const blocked = new Map<string, string>();
						const previews = [];
						for (const [index, skill] of handle.skills.entries()) {
							const preview = await previewSkill(
								handle,
								skill,
								directory,
								index,
							);
							if (preview.blocked) blocked.set(skill.name, preview.blocked);
							const reason =
								preview.blocked ?? (await conflict(skill.name, installed));
							previews.push({
								name: skill.name,
								description: skill.description,
								path: skill.path ?? ".",
								readme: preview.readme,
								...(reason === undefined ? {} : { conflict: reason }),
							});
						}
						const sourceId = randomUUID();
						const expiresAt = Date.now() + (options.sourceTtlMs ?? 15 * 60_000);
						const review: LibraryResolvedSource = {
							sourceId,
							source,
							type: handle.source.type,
							url: handle.source.url,
							...(handle.source.commit === undefined
								? {}
								: { commit: handle.source.commit }),
							expiresAt,
							skills: previews,
							duplicates: handle.skills
								.filter((skill) => skill.duplicates?.length)
								.map((skill) => ({
									name: skill.name,
									paths: [skill.path ?? ".", ...(skill.duplicates ?? [])],
								})),
						};
						const timer = setTimeout(
							() => {
								void exclusive(() => disposeSession(sourceId)).catch(
									(error: unknown) => cleanupErrors.push(error),
								);
							},
							Math.max(1, expiresAt - Date.now()),
						);
						timer.unref();
						sessions.set(sourceId, {
							handle,
							directory,
							review,
							blocked,
							timer,
						});
						return review;
					} catch (error) {
						const cleanup = await Promise.allSettled([
							handle.dispose(),
							directory
								? rm(directory, { recursive: true, force: true })
								: Promise.resolve(),
						]);
						cleanupErrors.push(
							...cleanup
								.filter((result) => result.status === "rejected")
								.map((result) => result.reason),
						);
						throw error;
					}
				}),
			),

		install: (input) =>
			track(() =>
				exclusive(async () => {
					assertOpen();
					const parsed = installSchema.safeParse(input);
					if (!parsed.success)
						throw new LibraryError(
							400,
							"INVALID_INSTALL",
							"请选择来源中有效的技能名称",
						);
					const request = parsed.data;
					const session = sessions.get(request.sourceId);
					if (!session || session.review.expiresAt <= Date.now())
						throw new LibraryError(
							410,
							"SOURCE_EXPIRED",
							"审查来源已过期，请重新解析并审查",
						);
					const names = [...new Set(request.names)];
					const before = await inventory();
					for (const name of names) {
						if (!session.handle.skills.some((skill) => skill.name === name))
							throw new LibraryError(
								400,
								"UNKNOWN_SKILL",
								`来源中没有技能：${name}`,
							);
						const reason =
							session.blocked.get(name) ?? (await conflict(name, before));
						if (reason)
							throw new LibraryError(
								409,
								"SKILL_CONFLICT",
								`${name}：${reason}`,
							);
					}
					await assertProjectPaths();
					let result: Awaited<ReturnType<typeof sdk.installSkills>>;
					try {
						result = await sdk.installSkills(session.handle, {
							...STRICT_INSTALL,
							cwd: root,
							skills: names,
							lockfile: true,
							signal: controller.signal,
						});
					} catch (error) {
						await refresh();
						const actual = (await inventory()).filter((skill) =>
							names.includes(skill.name),
						);
						const failure = libraryError(error);
						throw new LibraryError(
							failure.status,
							failure.code,
							failure.message,
							{
								installed: actual.map((skill) => skill.name),
							},
						);
					}
					await refresh();
					const skills = await inventory();
					const installed = skills
						.filter(
							(skill) =>
								names.includes(skill.name) && skill.origin === "marketplace",
						)
						.map((skill) => skill.name);
					if (
						result.failed.length ||
						result.skipped.length ||
						installed.length !== names.length
					)
						throw new LibraryError(
							500,
							"INSTALL_INCOMPLETE",
							"部分技能未成功安装，请查看实际已安装列表",
							{ installed, failed: result.failed, skipped: result.skipped },
						);
					return { installed, skills };
				}),
			),

		remove: (input) =>
			track(() =>
				exclusive(async () => {
					assertOpen();
					const request = removeSchema.safeParse(input);
					if (!request.success)
						throw new LibraryError(400, "INVALID_REMOVE", "技能名称无效");
					const name = request.data.name;
					const current = (await inventory()).find(
						(skill) => skill.name === name,
					);
					if (!current)
						throw new LibraryError(
							404,
							"SKILL_NOT_FOUND",
							`技能未安装：${name}`,
						);
					if (!current.removable)
						throw new LibraryError(
							409,
							"REMOVE_BLOCKED",
							current.removeBlockedReason ?? "该技能不能卸载",
						);
					await assertProjectPaths();
					// These are aliases of the same neutral directory, not other agent directories.
					// Targeting only `universal` makes SDK keep the canonical copy for detected aliases.
					const agents = sdk
						.getSupportedAgents()
						.filter((agent) => agent.projectSkillsDir === MANAGED_SKILL_DIR)
						.map((agent) => agent.id);
					let result: Awaited<ReturnType<typeof sdk.removeSkills>>;
					try {
						result = await sdk.removeSkills([name], {
							cwd: root,
							scope: "project",
							agents,
							telemetry: false,
							lockfile: true,
						});
					} catch (error) {
						await refresh();
						const failure = libraryError(error);
						throw new LibraryError(
							failure.status,
							failure.code,
							failure.message,
							{
								removed: (await stat(join(managedRoot, name))) ? [] : [name],
							},
						);
					}
					await refresh();
					const skills = await inventory();
					const remains = await stat(join(managedRoot, name));
					if (
						result.failed.length ||
						result.notFound.length ||
						!result.removed.includes(name) ||
						remains ||
						(await readLock()).skills[name] !== undefined
					)
						throw new LibraryError(
							409,
							"REMOVE_INCOMPLETE",
							"技能尚未完全卸载；可能仍被其他 agent 使用",
							{
								removed: remains ? [] : [name],
								failed: result.failed,
								notFound: result.notFound,
							},
						);
					return { removed: [name], skills };
				}),
			),

		close() {
			closing ??= (async () => {
				controller.abort(new Error("技能库服务正在关闭"));
				await Promise.allSettled([...pending, installQueue.drain()]);
				const results = await Promise.allSettled(
					[...sessions.keys()].map(disposeSession),
				);
				const errors = [
					...cleanupErrors,
					...results
						.filter((result) => result.status === "rejected")
						.map((result) => result.reason),
				];
				if (errors.length)
					throw new AggregateError(errors, "技能库资源清理失败");
			})();
			return closing;
		},
	};
}

function sourceInput(input: unknown): string {
	const parsed = z.string().trim().min(3).max(2048).safeParse(input);
	if (!parsed.success)
		throw new LibraryError(
			400,
			"INVALID_SOURCE",
			"请输入 GitHub owner/repo 或仓库链接",
		);
	const value = parsed.data;
	if (
		/^[a-z0-9][a-z0-9-]*\/[a-z0-9_.-]+(?:@[a-z0-9-]+)?(?:#[a-z0-9_./-]+)?$/iu.test(
			value,
		)
	)
		return value;
	try {
		const url = new URL(value);
		if (
			url.protocol === "https:" &&
			url.hostname === "github.com" &&
			!url.username &&
			!url.password &&
			!url.port &&
			!url.search &&
			url.pathname.split("/").filter(Boolean).length >= 2
		)
			return value;
	} catch {}
	throw new LibraryError(
		400,
		"INVALID_SOURCE",
		"目前支持 GitHub owner/repo 或 https://github.com 仓库链接",
	);
}

function within(root: string, path: string) {
	const value = relative(root, path);
	return (
		value === "" ||
		(!isAbsolute(value) && value !== ".." && !value.startsWith(`..${sep}`))
	);
}

async function stat(path: string) {
	return lstat(path).catch((error: unknown) => {
		if (missing(error)) return undefined;
		throw error;
	});
}

function missing(error: unknown) {
	return (
		typeof error === "object" &&
		error !== null &&
		"code" in error &&
		error.code === "ENOENT"
	);
}

function message(error: unknown) {
	return redact(error instanceof Error ? error.message : String(error));
}

function libraryError(error: unknown): LibraryError {
	if (error instanceof SkillEvolutionError)
		return new LibraryError(error.status, "SKILL_UPDATE", error.message);
	if (error instanceof z.ZodError)
		return new LibraryError(
			400,
			"INVALID_SKILL_UPDATE",
			error.issues.map((i) => i.message).join("；"),
		);
	if (error instanceof LibraryError) return error;
	if (skillsSdk.isDiagnostic(error)) {
		const code = error.code ?? "SKILLS_ERROR";
		const status =
			code === "SKILLS_INVALID_LOCAL_LOCK"
				? 409
				: code.includes("INVALID") ||
						code.includes("NO_MATCHING") ||
						code.includes("NO_VALID")
					? 400
					: code.includes("FETCH") ||
							code.includes("GIT_") ||
							code.includes("DOWNLOAD")
						? 502
						: 500;
		return new LibraryError(status, code, message(error));
	}
	return new LibraryError(500, "LIBRARY_ERROR", message(error));
}
