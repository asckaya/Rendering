import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { Context } from "hono";
import { Hono } from "hono";
import { compress } from "hono/compress";
import { ExpertProfileError } from "../../core/config/expert-profile.ts";
import { taskOptionsSchema } from "../../core/config/task-options.ts";
import { themeInfo } from "../../core/design/design-tokens.ts";
import {
	KNOWLEDGE_KINDS,
	type KnowledgeKind,
} from "../../core/knowledge/types.ts";
import {
	CAPABILITIES,
	capabilitySummary,
} from "../../core/run/capabilities.ts";
import { slugify } from "../../core/run/project.ts";
import { statePaths } from "../../core/run/state-paths.ts";
import { loadWorkflowSpecs } from "../../core/run/workflow-spec.ts";
import {
	ArtifactAccessError,
	previewHeaders,
	projectPreviewKey,
} from "../../services/artifact-service.ts";
import type { KnowledgeService } from "../../services/knowledge-service.ts";
import { KnowledgeError } from "../../services/knowledge-service.ts";
import type { Rendering } from "../../services/rendering-service.ts";
import {
	type createSettingsService,
	SettingsError,
} from "../../services/settings-service.ts";
import { LibraryError } from "../../services/skill-library-service.ts";
import type { SkillLibraryService } from "../../services/skill-library-types.ts";
import {
	saveTaskAttachment,
	taskAttachment,
} from "../../services/task-attachments.ts";
import { TaskOptionsError } from "../../services/task-options.ts";
import type { Auth } from "./auth.ts";
import { expertInfo, skillInfo } from "./catalog.ts";
import {
	ATTACHMENT_JSON_LIMIT,
	allowedOrigin,
	cors,
	type HttpEnv,
	IMPORTED_TOKENS_JSON_LIMIT,
	isJsonObject,
	jsonBodyLimit,
	readJson,
	send,
	sendFile,
} from "./respond.ts";
import { sseResponse } from "./sse.ts";

const PREVIEW_HOST = /^([a-z0-9_-]+)\.localhost(?::\d+)?$/u;
const PREVIEW_PATH = /^\/preview\/([a-z0-9_-]+)\/(.*)$/u;

/** A preview request served either from a subdomain or from the `/preview/<delivery>/` prefix. */
export type PreviewTarget =
	| { readonly kind: "host"; readonly host: string }
	| { readonly kind: "path"; readonly host: string; readonly pathname: string };

/** The preview host wins over the path prefix, matching the adapter's long-standing precedence. */
export function previewTarget(request: Request): PreviewTarget | undefined {
	const requestUrl = new URL(request.url);
	const host = PREVIEW_HOST.exec(
		request.headers.get("host") ?? requestUrl.host,
	);
	if (host?.[1] !== undefined) return { kind: "host", host: host[1] };
	const path = PREVIEW_PATH.exec(requestUrl.pathname);
	if (path?.[1] !== undefined)
		return { kind: "path", host: path[1], pathname: path[2] ?? "" };
	return undefined;
}

export interface AppDependencies {
	readonly rendering: Rendering;
	readonly auth: Auth;
	readonly settings?: ReturnType<typeof createSettingsService>;
	readonly library?: SkillLibraryService;
}

/**
 * Route table. Protocol mapping only; all behaviour lives in Rendering.
 *
 * GET  /health            liveness plus skill count
 * GET  /experts           expert catalog
 * GET  /skills            skill catalog
 * GET  /themes            theme catalog
 * GET  /runs?limit=20     history
 * GET  /runs/:id          one run with events and artifacts
 * POST /runs              { input } → SSE event stream
 * GET  /runs/:id/artifacts[/name]   this round's delivery snapshot
 */
export function createApp(deps: AppDependencies): Hono<HttpEnv> {
	const { rendering, auth, settings, library } = deps;
	const app = new Hono<HttpEnv>();

	// Sandboxed preview pages are public capability URLs, so they are answered before auth.
	app.use("*", async (c, next) => {
		const request = c.req.raw;
		const target = previewTarget(request);
		if (target === undefined) return next();
		if (c.req.method !== "GET" && c.req.method !== "HEAD")
			return new Response(null, { status: 405 });

		try {
			const pathname = new URL(request.url).pathname;
			const resource = await rendering.artifacts.previewResource(
				target.host,
				decodeURIComponent(
					target.kind === "path" ? target.pathname : pathname.slice(1),
				) || "page.html",
			);
			return new Response(resource.data, {
				status: 200,
				headers: previewHeaders(
					resource.name,
					target.kind === "path"
						? new URL(request.url).origin
						: `http://${target.host}.localhost:${c.env.localPort}`,
					resource.immutable,
					// Sandboxed pages have an opaque origin. Only their capability-addressed
					// preview assets accept it; authenticated API responses never do.
					request.headers.get("origin") === "null"
						? "null"
						: allowedOrigin(request),
				),
			});
		} catch (error) {
			return new Response(errorMessage(error), {
				status: errorStatus(error),
				headers: {
					"content-type": "text/plain; charset=utf-8",
					"access-control-allow-origin": allowedOrigin(request),
				},
			});
		}
	});

	// Transcripts are large JSON; event streams stay uncompressed so frames flush as they arrive.
	// Previews answer before this point: their public headers stay exactly as issued.
	app.use("*", compress());
	app.use("*", cors);
	app.use("*", async (c, next) => {
		if (c.req.method === "OPTIONS") return c.body(null, 204);
		await next();
	});

	// Only liveness, the browser bootstrap and admin user management are open; everything else
	// needs a user token.
	const publicPaths = new Set(["/health", "/session", "/users"]);
	app.use("*", async (c, next) => {
		if (publicPaths.has(c.req.path)) {
			await next();
			return;
		}
		const user = auth.authenticate(c.req.raw);
		if (user === undefined) {
			return send(c, 401, {
				error: "需要令牌",
				hint: "把 .rendering/projects/server-token 的内容放进 Authorization: Bearer <token>",
			});
		}
		c.set("user", user);
		await next();
	});

	app.all("/health", (c) =>
		send(c, 200, { ok: true, skills: rendering.skills.length }),
	);

	// The renderer bootstraps with this once per page load. A remote deployment has no
	// bootstrap: the browser presents a token issued by an admin.
	app.all("/session", (c) => {
		const request = c.req.raw;
		const user = auth.authenticate(request);
		const admin = auth.isAdmin(request, c.env.remoteAddress);
		// A presented token identifies the person; the bootstrap token is for the local page that has none.
		if (user !== undefined)
			return send(c, 200, { user, ...(admin ? { admin: true } : {}) });
		const token = auth.bootstrapToken(c.env.remoteAddress);
		if (token !== undefined)
			return send(c, 200, { token, ...(admin ? { admin: true } : {}) });
		return admin
			? send(c, 200, { admin: true })
			: send(c, 401, { error: "需要令牌" });
	});

	// Admin user management authenticates with the admin credential, not a user token.
	app.all("/users", jsonBodyLimit(), async (c) => {
		if (!auth.isAdmin(c.req.raw, c.env.remoteAddress))
			return send(c, 403, { error: "只有管理员可以管理用户" });
		if (c.req.method === "GET")
			return send(c, 200, { users: auth.users.list() });
		if (c.req.method === "POST") {
			const body = await readJson(c);
			const name = typeof body.name === "string" ? body.name.trim() : "";
			if (name.length === 0 || name.length > 64)
				return send(c, 400, { error: "用户名称不能为空" });
			return send(c, 201, auth.users.create(name));
		}
		return send(c, 405, { error: "不支持的请求方法" });
	});

	app.get("/runs/:id/artifacts", async (c) => {
		const user = c.get("user");
		try {
			const id = c.req.param("id");
			if (rendering.status(id, user.id) === undefined)
				return send(c, 404, { error: "not found" });
			const manifest = await rendering.artifacts.runManifest(id);
			return send(c, 200, {
				...manifest,
				...(manifest.previewEntry
					? {
							previewUrl: `/api/preview/${id}/${manifest.previewEntry}`,
						}
					: {}),
			});
		} catch (error) {
			if (error instanceof ArtifactAccessError)
				return send(c, error.status, {
					error: error.message,
					code: error.code,
				});
			throw error;
		}
	});

	app.get("/runs/:id/artifacts/:name{.+}", async (c) => {
		const user = c.get("user");
		try {
			const id = c.req.param("id");
			if (rendering.status(id, user.id) === undefined)
				return send(c, 404, { error: "not found" });
			const name = c.req.param("name");
			return sendFile(c, name, await rendering.artifacts.readRun(id, name));
		} catch (error) {
			if (error instanceof ArtifactAccessError)
				return send(c, error.status, {
					error: error.message,
					code: error.code,
				});
			throw error;
		}
	});

	app.get("/projects/:id/artifacts", async (c) => {
		const user = c.get("user");
		try {
			const id = c.req.param("id");
			const manifest = await rendering.artifacts.projectManifest(id, user.id);
			return send(c, 200, {
				...manifest,
				...(manifest.previewEntry
					? {
							previewUrl: `/api/preview/project-${projectPreviewKey(user.id, id)}/${manifest.previewEntry}`,
						}
					: {}),
			});
		} catch (error) {
			if (error instanceof ArtifactAccessError)
				return send(c, error.status, {
					error: error.message,
					code: error.code,
				});
			throw error;
		}
	});

	app.get("/projects/:id/artifacts/:name{.+}", async (c) => {
		const user = c.get("user");
		try {
			const id = c.req.param("id");
			const name = c.req.param("name");
			return sendFile(
				c,
				name,
				await rendering.artifacts.readProject(id, name, user.id),
			);
		} catch (error) {
			if (error instanceof ArtifactAccessError)
				return send(c, error.status, {
					error: error.message,
					code: error.code,
				});
			throw error;
		}
	});

	registerLibraryRoutes(app, library);
	registerKnowledgeRoutes(app, rendering.knowledge, auth);
	registerSettingsRoutes(app, settings, auth);
	registerExpertRoutes(app, rendering, settings);
	registerProjectThreadRoutes(app, rendering);

	// Uploaded tokens live with the other runtime state, keyed by content hash so re-uploading is free.
	app.post(
		"/attachments",
		jsonBodyLimit(ATTACHMENT_JSON_LIMIT, 400),
		async (c) => {
			try {
				return send(
					c,
					201,
					await saveTaskAttachment(
						rendering.configuration().rootDir,
						c.get("user").id,
						await readJson(c),
					),
				);
			} catch (error) {
				return send(c, 400, {
					error: error instanceof Error ? error.message : "附件上传失败",
				});
			}
		},
	);

	app.get("/attachments/:id", async (c) => {
		try {
			return send(
				c,
				200,
				await taskAttachment(
					rendering.configuration().rootDir,
					c.get("user").id,
					c.req.param("id"),
				),
			);
		} catch {
			return send(c, 404, { error: "附件不存在或无权访问" });
		}
	});

	async function saveImportedTokens(
		root: string,
		body: Record<string, unknown>,
	) {
		if (typeof body.content !== "string") throw new Error("缺少设计令牌内容");
		const bytes = Buffer.from(body.content, "utf8");
		if (bytes.byteLength > 2 * 1024 * 1024)
			throw new Error("设计令牌超过 2 MiB");
		const parsed: unknown = JSON.parse(body.content);
		if (!isJsonObject(parsed)) throw new Error("设计令牌必须是 JSON 对象");
		const name = createHash("sha256").update(bytes).digest("hex").slice(0, 16);
		const target = join(statePaths(root).imports, `${name}.json`);
		await mkdir(dirname(target), { recursive: true });
		await writeFile(target, bytes, "utf8");
		return relative(root, target).split(sep).join("/");
	}

	// Capability list: the client builds pages from this table, the backend never knows the layout.
	// Orchestration is visible: the client can edit steps, models and tools.
	app.all("/workflows", async (c) => {
		const specs = await loadWorkflowSpecs(rendering.workflowDirs);
		return send(c, 200, { workflows: specs });
	});

	// A browser can hand over content, not a path: store the upload where the backend can read it.
	app.all(
		"/import/tokens",
		jsonBodyLimit(IMPORTED_TOKENS_JSON_LIMIT, 400),
		async (c) => {
			if (c.req.method !== "POST")
				return send(c, 405, { error: "不支持的请求方法" });
			try {
				const body = await readJson(c);
				const path = await saveImportedTokens(
					rendering.configuration().rootDir,
					body,
				);
				return send(c, 200, { path });
			} catch (error) {
				return send(c, 400, {
					error: error instanceof Error ? error.message : String(error),
				});
			}
		},
	);

	app.all("/capabilities", (c) =>
		send(c, 200, {
			summary: capabilitySummary(),
			items: CAPABILITIES,
		}),
	);

	app.all("/skills", (c) =>
		send(c, 200, {
			skills: rendering.skills.map(skillInfo),
		}),
	);

	app.all("/themes", (c) =>
		send(c, 200, {
			themes: rendering.themes.map(themeInfo),
		}),
	);

	registerRunsRoutes(app, rendering);

	app.notFound((c) => send(c, 404, { error: "not found" }));
	app.onError((error, c) => {
		if (error instanceof LibraryError)
			return send(c, error.status, {
				error: error.message,
				code: error.code,
				details: error.details,
			});
		if (error instanceof KnowledgeError)
			return send(c, error.status, { error: error.message, code: error.code });
		return send(c, error instanceof SyntaxError ? 400 : 500, {
			error: errorMessage(error),
		});
	});

	return app;
}

function registerLibraryRoutes(
	app: Hono<HttpEnv>,
	library: SkillLibraryService | undefined,
): void {
	if (library === undefined) {
		app.all("/library", (c) => send(c, 503, { error: "技能库暂不可用" }));
		app.all("/library/*", (c) => send(c, 503, { error: "技能库暂不可用" }));
		return;
	}

	app.get("/library/evolution", async (c) =>
		send(c, 200, await library.evolve("catalog")),
	);
	app.get("/library/installed", async (c) =>
		send(c, 200, await library.list()),
	);
	app.get("/library/search", async (c) =>
		send(c, 200, await library.search(c.req.query("q") ?? "")),
	);

	const evolve = async (c: Context<HttpEnv>, scope: string) => {
		const controller = new AbortController();
		const signal = c.req.raw.signal;
		const closed = () => {
			controller.abort(new Error("客户端已取消技能修改生成"));
		};
		if (signal.aborted) closed();
		else signal.addEventListener("abort", closed, { once: true });
		try {
			return send(
				c,
				200,
				await library.evolve(scope, await readJson(c), controller.signal),
			);
		} finally {
			signal.removeEventListener("abort", closed);
		}
	};

	app.post("/library/evolution", jsonBodyLimit(), (c) => evolve(c, ""));
	app.post("/library/evolution/:scope", jsonBodyLimit(), (c) =>
		evolve(c, c.req.param("scope") ?? ""),
	);

	app.post("/library/sources", jsonBodyLimit(), async (c) => {
		const body = await readJson(c);
		if (typeof body.source !== "string")
			return send(c, 400, { error: "请填写技能仓库地址" });
		return send(c, 200, await library.resolve(body.source));
	});

	app.post("/library/install", jsonBodyLimit(), async (c) =>
		send(c, 200, await library.install(await readJson(c))),
	);

	app.post("/library/remove", jsonBodyLimit(), async (c) =>
		send(c, 200, await library.remove(await readJson(c))),
	);

	const unsupported = (c: Context<HttpEnv>) =>
		send(c, 405, { error: "不支持的技能库操作" });
	app.all("/library", unsupported);
	app.all("/library/*", unsupported);
}

function registerKnowledgeRoutes(
	app: Hono<HttpEnv>,
	knowledge: KnowledgeService | undefined,
	auth: Auth,
): void {
	if (knowledge === undefined) {
		app.all("/knowledge", (c) =>
			send(c, 503, { error: "知识库暂不可用：未配置 PostgreSQL 知识库连接" }),
		);
		app.all("/knowledge/*", (c) =>
			send(c, 503, { error: "知识库暂不可用：未配置 PostgreSQL 知识库连接" }),
		);
		return;
	}
	const failure = (c: Context<HttpEnv>, error: unknown): Response => {
		if (error instanceof KnowledgeError)
			return send(c, error.status, { error: error.message, code: error.code });
		if (error instanceof SyntaxError)
			return send(c, 400, { error: "请求体不是合法 JSON" });
		throw error;
	};
	const admin = (c: Context<HttpEnv>) =>
		auth.isAdmin(c.req.raw, c.env.remoteAddress);

	app.get("/knowledge", async (c) => {
		if (!admin(c))
			return send(c, 403, { error: "只有管理员可以查看知识库文档列表" });
		return send(c, 200, { sources: await knowledge.list() });
	});

	app.get("/knowledge/sources/:id", async (c) => {
		if (!admin(c))
			return send(c, 403, { error: "只有管理员可以查看知识库文档版本" });
		try {
			const detail = await knowledge.source(
				c.req.param("id"),
				c.req.query("version") || undefined,
			);
			return detail === undefined
				? send(c, 404, { error: "知识文档不存在" })
				: send(c, 200, detail);
		} catch (error) {
			return failure(c, error);
		}
	});

	app.get("/knowledge/search", async (c) => {
		try {
			const kindParam = c.req.query("kind");
			if (
				kindParam !== undefined &&
				kindParam.length > 0 &&
				!KNOWLEDGE_KINDS.includes(kindParam as KnowledgeKind)
			)
				return send(c, 400, { error: "知识条目类型不正确" });
			const limitParam = c.req.query("limit");
			const limit =
				limitParam === undefined || limitParam.length === 0
					? undefined
					: Number(limitParam);
			if (
				limit !== undefined &&
				(!Number.isInteger(limit) || limit < 1 || limit > 10)
			)
				return send(c, 400, { error: "limit 必须是 1–10 的整数" });
			const project = c.req.query("project")?.trim();
			if (!admin(c) && !project)
				return send(c, 400, { error: "检索需要指定项目范围 project" });
			const query = c.req.query("q") ?? "";
			if (query.trim().length === 0)
				return send(c, 400, { error: "检索词需要 1–500 个字符" });
			return send(
				c,
				200,
				await knowledge.search({
					query,
					...(kindParam && kindParam.length > 0
						? { kind: kindParam as KnowledgeKind }
						: {}),
					...(limit === undefined ? {} : { limit }),
					...(project ? { project } : {}),
				}),
			);
		} catch (error) {
			return failure(c, error);
		}
	});

	app.post(
		"/knowledge/import",
		jsonBodyLimit(ATTACHMENT_JSON_LIMIT, 400),
		async (c) => {
			if (!admin(c))
				return send(c, 403, { error: "只有管理员可以导入知识库文档" });
			try {
				const body = await readJson(c);
				const name = typeof body.name === "string" ? body.name.trim() : "";
				const content = typeof body.content === "string" ? body.content : "";
				if (name.length === 0 || content.length === 0)
					return send(c, 400, { error: "缺少文件名或文档内容" });
				const bytes = Buffer.from(content, "base64");
				if (bytes.toString("base64") !== content)
					return send(c, 400, { error: "文档编码无效" });
				if (body.title !== undefined && typeof body.title !== "string")
					return send(c, 400, { error: "title 必须是字符串" });
				if (body.note !== undefined && typeof body.note !== "string")
					return send(c, 400, { error: "note 必须是字符串" });
				if (body.sourceId !== undefined && typeof body.sourceId !== "string")
					return send(c, 400, { error: "sourceId 必须是字符串" });
				if (body.publish !== undefined && typeof body.publish !== "boolean")
					return send(c, 400, { error: "publish 必须是布尔值" });
				if (
					body.project !== undefined &&
					body.project !== null &&
					typeof body.project !== "string"
				)
					return send(c, 400, { error: "project 必须是字符串或 null" });
				const detail = await knowledge.importDocument({
					name,
					bytes: new Uint8Array(
						bytes.buffer,
						bytes.byteOffset,
						bytes.byteLength,
					),
					createdBy: c.get("user").id,
					publish: body.publish === true,
					...(typeof body.title === "string" && body.title.trim().length > 0
						? { title: body.title.trim() }
						: {}),
					...(typeof body.note === "string" && body.note.trim().length > 0
						? { note: body.note.trim() }
						: {}),
					...(typeof body.sourceId === "string" &&
					body.sourceId.trim().length > 0
						? { sourceId: body.sourceId.trim() }
						: {}),
					...(body.project === null || typeof body.project === "string"
						? { project: body.project }
						: {}),
				});
				return send(c, 201, detail);
			} catch (error) {
				return failure(c, error);
			}
		},
	);

	app.post("/knowledge/versions/:id/publish", async (c) => {
		if (!admin(c))
			return send(c, 403, { error: "只有管理员可以发布知识库版本" });
		try {
			return send(c, 200, await knowledge.publish(c.req.param("id")));
		} catch (error) {
			return failure(c, error);
		}
	});
}

function registerSettingsRoutes(
	app: Hono<HttpEnv>,
	settings: ReturnType<typeof createSettingsService> | undefined,
	auth: Auth,
): void {
	const handler = async (c: Context<HttpEnv>) => {
		if (settings === undefined)
			return send(c, 503, { error: "当前服务未启用配置管理" });
		if (c.req.method !== "GET" && !auth.isAdmin(c.req.raw, c.env.remoteAddress))
			return send(c, 403, { error: "只有管理员可以修改全局配置" });
		try {
			if (c.req.method === "GET" && !c.req.path.endsWith("/credentials"))
				return send(c, 200, await settings.snapshot());
			if (c.req.method === "POST") {
				const body = await readJson(c);
				return send(
					c,
					200,
					c.req.path.endsWith("/credentials")
						? await settings.credential(body)
						: await settings.save(body),
				);
			}
			return send(c, 405, { error: "不支持的请求方法" });
		} catch (error) {
			if (error instanceof SettingsError || error instanceof SyntaxError)
				return send(c, error instanceof SettingsError ? error.status : 400, {
					error: error.message,
				});
			throw error;
		}
	};
	app.all("/settings", jsonBodyLimit(), handler);
	app.all("/settings/credentials", jsonBodyLimit(), handler);
}

function registerExpertRoutes(
	app: Hono<HttpEnv>,
	rendering: Rendering,
	settings: ReturnType<typeof createSettingsService> | undefined,
): void {
	app.all("/experts", (c) => {
		if (settings === undefined)
			return send(c, 503, { error: "当前服务未启用配置管理" });
		return send(c, 200, { experts: rendering.experts.map(expertInfo) });
	});

	app.all(
		"/experts/:id{[a-z0-9-]+}/instructions",
		jsonBodyLimit(),
		async (c) => {
			if (settings === undefined)
				return send(c, 503, { error: "当前服务未启用配置管理" });
			const id = c.req.param("id");
			try {
				if (c.req.method === "GET")
					return send(c, 200, await settings.expertInstructions(id));
				if (c.req.method === "PUT") {
					const body = await readJson(c);
					if (typeof body.text !== "string")
						return send(c, 400, { error: "缺少 text" });
					return send(
						c,
						200,
						await settings.saveExpertInstructions(id, body.text),
					);
				}
				if (c.req.method === "DELETE")
					return send(c, 200, await settings.clearExpertInstructions(id));
				return send(c, 405, { error: "不支持的专家操作" });
			} catch (error) {
				if (
					error instanceof SettingsError ||
					error instanceof ExpertProfileError
				)
					return send(c, error.status, { error: error.message });
				if (error instanceof SyntaxError)
					return send(c, 400, { error: "请求体不是合法 JSON" });
				throw error;
			}
		},
	);
}

function registerProjectThreadRoutes(
	app: Hono<HttpEnv>,
	rendering: Rendering,
): void {
	app.all("/projects", jsonBodyLimit(), async (c) => {
		const user = c.get("user");
		if (c.req.method === "GET")
			return send(c, 200, { projects: await rendering.projects(user.id) });
		if (c.req.method === "POST") {
			try {
				const body = await readJson(c);
				if (typeof body.name !== "string")
					return send(c, 400, { error: "缺少项目名称" });
				return send(c, 201, await rendering.createProject(body.name, user.id));
			} catch (error) {
				return send(c, 409, { error: errorMessage(error) });
			}
		}
		return send(c, 405, { error: "不支持的请求方法" });
	});

	const project = async (c: Context<HttpEnv, "/projects/:id">) => {
		const user = c.get("user");
		try {
			const id = c.req.param("id");
			if (c.req.method === "DELETE")
				return send(c, 200, await rendering.deleteProject(id, user.id));
			const body = await readJson(c);
			const name = typeof body.name === "string" ? body.name : undefined;
			const pinned = typeof body.pinned === "boolean" ? body.pinned : undefined;
			if (name === undefined && pinned === undefined)
				return send(c, 400, { error: "请提供要修改的项目字段" });
			return send(
				c,
				200,
				await rendering.updateProject(
					id,
					{
						...(name === undefined ? {} : { name }),
						...(pinned === undefined ? {} : { pinned }),
					},
					user.id,
				),
			);
		} catch (error) {
			if (error instanceof SyntaxError)
				return send(c, 400, { error: "请求体不是合法 JSON" });
			const message = errorMessage(error);
			return send(c, message.includes("不存在") ? 404 : 409, {
				error: message,
			});
		}
	};
	app.patch("/projects/:id", jsonBodyLimit(), project);
	app.delete("/projects/:id", project);

	const thread = async (c: Context<HttpEnv, "/threads/:id">) => {
		const user = c.get("user");
		try {
			const id = c.req.param("id");
			if (c.req.method === "DELETE")
				return send(c, 200, await rendering.deleteThread(id, user.id));
			const body = await readJson(c);
			const title =
				body.title === null || typeof body.title === "string"
					? body.title
					: undefined;
			const pinned = typeof body.pinned === "boolean" ? body.pinned : undefined;
			if (title === undefined && pinned === undefined)
				return send(c, 400, { error: "请提供要修改的会话字段" });
			return send(
				c,
				200,
				await rendering.updateThread(
					id,
					{
						...(title === undefined ? {} : { title }),
						...(pinned === undefined ? {} : { pinned }),
					},
					user.id,
				),
			);
		} catch (error) {
			if (error instanceof SyntaxError)
				return send(c, 400, { error: "请求体不是合法 JSON" });
			const message = errorMessage(error);
			return send(c, message.includes("不存在") ? 404 : 409, {
				error: message,
			});
		}
	};
	app.patch("/threads/:id", jsonBodyLimit(), thread);
	app.delete("/threads/:id", thread);
}

function registerRunsRoutes(app: Hono<HttpEnv>, rendering: Rendering): void {
	app.post("/runs", jsonBodyLimit(), (c) => streamRun(c, rendering));

	app.get("/runs", (c) => {
		const limit = Number(c.req.query("limit") ?? 20);
		return send(c, 200, {
			runs: rendering.history(
				Number.isFinite(limit) ? limit : 20,
				c.get("user").id,
			),
		});
	});

	app.get("/runs/active", (c) =>
		send(c, 200, { runs: rendering.activeRuns(c.get("user").id) }),
	);

	app.post("/runs/:id/cancel", (c) =>
		rendering.cancel(c.req.param("id"), c.get("user").id)
			? send(c, 202, { ok: true })
			: send(c, 409, {
					error: "当前服务没有持有这个任务，无法请求停止。",
				}),
	);

	app.post("/runs/:id/resume", async (c) => {
		try {
			const handle = await rendering.resume(
				c.req.param("id"),
				c.get("user").id,
			);
			void (async () => {
				for await (const event of handle.events) void event;
			})();
			void handle.result.catch(() => undefined);
			return send(c, 202, { id: handle.id });
		} catch (error) {
			return send(c, 409, { error: errorMessage(error) });
		}
	});

	app.post("/runs/:id/remove-execution-limits", async (c) => {
		try {
			const id = c.req.param("id");
			if (rendering.status(id, c.get("user").id) === undefined)
				throw new Error("任务不存在");
			await rendering.removeExecutionLimits(id);
			return send(c, 200, { ok: true });
		} catch (error) {
			return send(c, 409, { error: errorMessage(error) });
		}
	});

	// Answer a running question: POST /runs/:id/answers { answers: {...} }
	app.post("/runs/:id/answers", jsonBodyLimit(), async (c) => {
		const user = c.get("user");
		const runId = c.req.param("id");
		if (rendering.status(runId, user.id) === undefined)
			return send(c, 404, { error: "not found" });
		const body = await readJson(c);
		const answers = body.answers;

		if (!isJsonObject(answers))
			return send(c, 400, { error: "answers 必须是对象" });

		const normalized = Object.fromEntries(
			Object.entries(answers).map(([key, value]) => [key, String(value)]),
		);
		const formId = typeof body.formId === "string" ? body.formId : undefined;
		const problem = rendering.validateAnswer(runId, normalized, formId);
		if (problem)
			return send(c, problem.code === "INVALID_ANSWER" ? 422 : 409, {
				error: problem.message,
				code: problem.code,
			});
		const accepted = rendering.answer(runId, normalized, formId);

		return accepted
			? send(c, 202, { ok: true })
			: send(c, 409, { error: "该运行没有待回答的问题" });
	});

	// Reconnect: replay persisted events after `Last-Event-ID` (or ?since=) and keep polling.
	// Works from any worker because events live in the database, not in the process.
	app.get("/runs/:id/events", (c) => {
		const user = c.get("user");
		const id = c.req.param("id");
		if (rendering.status(id, user.id) === undefined)
			return send(c, 404, { error: "not found" });
		const cursorParam = c.req.header("last-event-id") ?? c.req.query("since");
		// Stored sequence numbers start at 0, so an absent cursor means -1 (everything).
		const since =
			cursorParam === undefined || cursorParam === ""
				? -1
				: Number(cursorParam);
		let cursor = Number.isFinite(since) ? Math.max(-1, Math.floor(since)) : -1;

		return sseResponse(c.req.raw, async (stream) => {
			let closed = false;
			let idle = 0;
			stream.onAbort(() => {
				closed = true;
			});
			while (!closed) {
				const page = rendering.eventsSince(id, cursor, 500);
				for (const { seq, event } of page) {
					cursor = seq;
					await stream.writeEvent(event, seq);
				}
				const status = rendering.status(id, user.id);
				if (status === undefined) break;
				if (
					page.length === 0 &&
					["done", "failed", "cancelled"].includes(status)
				)
					break;
				if (page.length === 0) {
					idle += 1;
					if (idle % 60 === 0 && !closed)
						await stream.writeComment("keep-alive");
					await delay(500);
				}
			}
		});
	});

	app.get("/runs/:id", async (c) => {
		// `after` turns this into a poll: only events past the caller's cursor come back.
		const after = Number(c.req.query("after") ?? -1);
		const found = await rendering.load(
			c.req.param("id"),
			c.get("user").id,
			Number.isFinite(after) ? Math.max(-1, Math.floor(after)) : -1,
		);
		return found ? send(c, 200, found) : send(c, 404, { error: "not found" });
	});
}

async function streamRun(
	c: Context<HttpEnv>,
	rendering: Rendering,
): Promise<Response> {
	const user = c.get("user");
	const body = await readJson(c);
	const input = typeof body.input === "string" ? body.input.trim() : "";
	if (input.length === 0) return send(c, 400, { error: "input 不能为空" });
	const parsed = taskOptionsSchema.safeParse(body.options ?? {});
	if (!parsed.success) return send(c, 400, { error: "任务选项格式不正确" });
	const project =
		typeof body.project === "string" ? slugify(body.project) : "default";
	let handle: ReturnType<Rendering["run"]>;
	try {
		handle = rendering.run(input, {
			project,
			task: parsed.data,
			userId: user.id,
		});
	} catch (error) {
		if (error instanceof TaskOptionsError)
			return send(c, 400, { error: error.message });
		throw error;
	}

	// The connection only subscribes; the service owns the run, so a page refresh never cancels it.
	const settled = handle.result.then(
		(outcome) => ({ outcome }),
		(error: unknown) => ({ error }),
	);
	return sseResponse(c.req.raw, async (stream) => {
		await stream.writeEvent({
			type: "run:id",
			id: handle.id,
		});

		// A model turn can stay silent for minutes; proxies and fetch clients drop an idle stream.
		const keepAlive = setInterval(() => {
			if (!stream.aborted) void stream.writeComment("keep-alive");
		}, 30_000);
		keepAlive.unref();
		try {
			for await (const event of handle.events)
				await stream.writeEvent(event, event.seq);
		} finally {
			clearInterval(keepAlive);
		}

		const result = await settled;
		if ("error" in result) throw result.error;
		const outcome = result.outcome;
		await stream.writeEvent({
			type: "result",
			id: outcome.id,
			files: outcome.files,
		});
	});
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function errorStatus(error: unknown): number {
	if (typeof error !== "object" || error === null || !("status" in error))
		return 500;
	return typeof error.status === "number" ? error.status : 500;
}
