import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname, join, relative, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { ExpertProfileError } from "../../core/config/expert-profile.ts";
import { taskOptionsSchema } from "../../core/config/task-options.ts";
import { themeInfo } from "../../core/design/design-tokens.ts";
import {
	CAPABILITIES,
	capabilitySummary,
} from "../../core/run/capabilities.ts";
import { slugify } from "../../core/run/project.ts";
import { statePaths } from "../../core/run/state-paths.ts";
import { loadWorkflowSpecs } from "../../core/run/workflow-spec.ts";
import {
	ArtifactAccessError,
	projectPreviewKey,
} from "../../services/artifact-service.ts";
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
import { allowedOrigin, cors, readJson, send, sendFile } from "./respond.ts";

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
export async function route(
	rendering: Rendering,
	request: IncomingMessage,
	response: ServerResponse,
	auth: Auth,
	settings?: ReturnType<typeof createSettingsService>,
	library?: SkillLibraryService,
): Promise<void> {
	cors(response, request);
	if (request.method === "OPTIONS") return send(response, 204, undefined);

	const url = new URL(request.url ?? "/", "http://localhost");
	const parts = url.pathname.split("/").filter((part) => part.length > 0);
	const user = auth.authenticate(request);
	if (url.pathname === "/health") {
		return send(response, 200, { ok: true, skills: rendering.skills.length });
	}
	// The renderer bootstraps with this once per page load. A remote deployment has no
	// bootstrap: the browser presents a token issued by an admin.
	if (url.pathname === "/session") {
		const admin = auth.isAdmin(request);
		// A presented token identifies the person; the bootstrap token is for the local page that has none.
		if (user !== undefined)
			return send(
				response,
				200,
				{ user, ...(admin ? { admin: true } : {}) },
				request,
			);
		const token = auth.bootstrapToken(request);
		if (token !== undefined)
			return send(
				response,
				200,
				{ token, ...(admin ? { admin: true } : {}) },
				request,
			);
		return admin
			? send(response, 200, { admin: true }, request)
			: send(response, 401, { error: "需要令牌" }, request);
	}
	// Admin user management authenticates with the admin credential, not a user token.
	if (url.pathname === "/users") {
		if (!auth.isAdmin(request))
			return send(response, 403, { error: "只有管理员可以管理用户" }, request);
		if (request.method === "GET")
			return send(response, 200, { users: auth.users.list() }, request);
		if (request.method === "POST") {
			const body = await readJson(request);
			const name = typeof body.name === "string" ? body.name.trim() : "";
			if (name.length === 0 || name.length > 64)
				return send(response, 400, { error: "用户名称不能为空" }, request);
			return send(response, 201, auth.users.create(name), request);
		}
		return send(response, 405, { error: "不支持的请求方法" }, request);
	}

	// Only liveness and the browser bootstrap are open; everything else needs a user token.
	if (user === undefined) {
		return send(
			response,
			401,
			{
				error: "需要令牌",
				hint: "把 .rendering/projects/server-token 的内容放进 Authorization: Bearer <token>",
			},
			request,
		);
	}
	if (
		(parts[0] === "runs" || parts[0] === "projects") &&
		parts[1] &&
		parts[2] === "artifacts" &&
		request.method === "GET"
	) {
		if (user === undefined)
			return send(response, 401, { error: "需要令牌" }, request);
		try {
			const id = decodeURIComponent(parts[1]);
			const scope = parts[0];
			if (scope === "runs" && !(await rendering.load(id, user.id)))
				return send(response, 404, { error: "not found" }, request);
			if (parts.length > 3) {
				const name = parts.slice(3).map(decodeURIComponent).join("/");
				const data =
					scope === "runs"
						? await rendering.artifacts.readRun(id, name)
						: await rendering.artifacts.readProject(id, name, user.id);
				return sendFile(response, name, data, request);
			}
			const manifest =
				scope === "runs"
					? await rendering.artifacts.runManifest(id)
					: await rendering.artifacts.projectManifest(id, user.id);
			const host =
				scope === "runs" ? id : `project-${projectPreviewKey(user.id, id)}`;
			return send(
				response,
				200,
				{
					...manifest,
					...(manifest.previewEntry
						? {
								previewUrl: `/api/preview/${host}/${manifest.previewEntry}`,
							}
						: {}),
				},
				request,
			);
		} catch (error) {
			if (error instanceof ArtifactAccessError)
				return send(
					response,
					error.status,
					{ error: error.message, code: error.code },
					request,
				);
			throw error;
		}
	}

	if (parts[0] === "library") {
		if (!library)
			return send(response, 503, { error: "技能库暂不可用" }, request);
		try {
			if (request.method === "GET" && parts[1] === "evolution")
				return send(response, 200, await library.evolve("catalog"), request);
			if (request.method === "GET" && parts[1] === "installed")
				return send(response, 200, await library.list(), request);
			if (request.method === "GET" && parts[1] === "search")
				return send(
					response,
					200,
					await library.search(url.searchParams.get("q") ?? ""),
					request,
				);
			if (request.method === "POST") {
				const body = await readJson(request);
				if (parts[1] === "evolution") {
					const controller = new AbortController();
					const closed = () => {
						if (!response.writableEnded)
							controller.abort(new Error("客户端已取消技能修改生成"));
					};
					response.on("close", closed);
					try {
						return send(
							response,
							200,
							await library.evolve(parts[2] ?? "", body, controller.signal),
							request,
						);
					} finally {
						response.off("close", closed);
					}
				}
				if (parts[1] === "sources") {
					if (typeof body.source !== "string")
						return send(
							response,
							400,
							{ error: "请填写技能仓库地址" },
							request,
						);
					return send(
						response,
						200,
						await library.resolve(body.source),
						request,
					);
				}
				if (parts[1] === "install")
					return send(response, 200, await library.install(body), request);
				if (parts[1] === "remove")
					return send(response, 200, await library.remove(body), request);
			}
			return send(response, 405, { error: "不支持的技能库操作" }, request);
		} catch (error) {
			if (error instanceof LibraryError)
				return send(
					response,
					error.status,
					{ error: error.message, code: error.code, details: error.details },
					request,
				);
			throw error;
		}
	}

	if (
		url.pathname === "/settings" ||
		url.pathname === "/settings/credentials"
	) {
		if (!settings)
			return send(response, 503, { error: "当前服务未启用配置管理" }, request);
		if (request.method !== "GET" && !auth.isAdmin(request))
			return send(
				response,
				403,
				{ error: "只有管理员可以修改全局配置" },
				request,
			);
		try {
			if (request.method === "GET" && url.pathname === "/settings")
				return send(response, 200, await settings.snapshot(), request);
			if (request.method === "POST") {
				const body = await readJson(request);
				return send(
					response,
					200,
					url.pathname.endsWith("/credentials")
						? await settings.credential(body)
						: await settings.save(body),
					request,
				);
			}
			return send(response, 405, { error: "不支持的请求方法" }, request);
		} catch (error) {
			if (error instanceof SettingsError || error instanceof SyntaxError)
				return send(
					response,
					error instanceof SettingsError ? error.status : 400,
					{ error: error.message },
					request,
				);
			throw error;
		}
	}

	// Uploaded tokens live with the other runtime state, keyed by content hash so re-uploading is free.
	if (url.pathname === "/attachments" && request.method === "POST") {
		try {
			return send(
				response,
				201,
				await saveTaskAttachment(
					rendering.configuration().rootDir,
					user.id,
					await readJson(request, 25 * 1024 * 1024),
				),
				request,
			);
		} catch (error) {
			return send(
				response,
				400,
				{ error: error instanceof Error ? error.message : "附件上传失败" },
				request,
			);
		}
	}
	if (
		parts[0] === "attachments" &&
		parts.length === 2 &&
		request.method === "GET"
	) {
		try {
			return send(
				response,
				200,
				await taskAttachment(
					rendering.configuration().rootDir,
					user.id,
					parts[1] ?? "",
				),
				request,
			);
		} catch {
			return send(response, 404, { error: "附件不存在或无权访问" }, request);
		}
	}

	async function saveImportedTokens(
		root: string,
		body: Record<string, unknown>,
	) {
		if (typeof body.content !== "string") throw new Error("缺少设计令牌内容");
		const bytes = Buffer.from(body.content, "utf8");
		if (bytes.byteLength > 2 * 1024 * 1024)
			throw new Error("设计令牌超过 2 MiB");
		const parsed: unknown = JSON.parse(body.content);
		if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
			throw new Error("设计令牌必须是 JSON 对象");
		const name = createHash("sha256").update(bytes).digest("hex").slice(0, 16);
		const target = join(statePaths(root).imports, `${name}.json`);
		await mkdir(dirname(target), { recursive: true });
		await writeFile(target, bytes, "utf8");
		return relative(root, target).split(sep).join("/");
	}

	const expertProfile = /^\/experts\/([a-z0-9-]+)\/instructions$/u.exec(
		url.pathname,
	);

	// Capability list: the client builds pages from this table, the backend never knows the layout.
	// Orchestration is visible: the client can edit steps, models and tools.
	if (url.pathname === "/workflows") {
		const specs = await loadWorkflowSpecs(rendering.workflowDirs);
		return send(response, 200, { workflows: specs });
	}

	// A browser can hand over content, not a path: store the upload where the backend can read it.
	if (url.pathname === "/import/tokens") {
		if (request.method !== "POST")
			return send(response, 405, { error: "不支持的请求方法" }, request);
		try {
			const body = await readJson(request, 4 * 1024 * 1024);
			const path = await saveImportedTokens(
				rendering.configuration().rootDir,
				body,
			);
			return send(response, 200, { path }, request);
		} catch (error) {
			return send(
				response,
				400,
				{ error: error instanceof Error ? error.message : String(error) },
				request,
			);
		}
	}

	if (url.pathname === "/capabilities") {
		return send(response, 200, {
			summary: capabilitySummary(),
			items: CAPABILITIES,
		});
	}

	if (url.pathname === "/experts" || expertProfile !== null) {
		if (!settings)
			return send(response, 503, { error: "当前服务未启用配置管理" }, request);
		try {
			if (url.pathname === "/experts")
				return send(
					response,
					200,
					{
						experts: rendering.experts.map(expertInfo),
					},
					request,
				);

			const id = expertProfile?.[1] ?? "";
			if (request.method === "GET")
				return send(
					response,
					200,
					await settings.expertInstructions(id),
					request,
				);
			if (request.method === "PUT") {
				const body = await readJson(request);
				if (typeof body.text !== "string")
					return send(response, 400, { error: "缺少 text" }, request);
				return send(
					response,
					200,
					await settings.saveExpertInstructions(id, body.text),
					request,
				);
			}
			if (request.method === "DELETE")
				return send(
					response,
					200,
					await settings.clearExpertInstructions(id),
					request,
				);
			return send(response, 405, { error: "不支持的专家操作" }, request);
		} catch (error) {
			if (error instanceof SettingsError || error instanceof ExpertProfileError)
				return send(response, error.status, { error: error.message }, request);
			if (error instanceof SyntaxError)
				return send(response, 400, { error: "请求体不是合法 JSON" }, request);
			throw error;
		}
	}

	if (url.pathname === "/skills") {
		return send(response, 200, {
			skills: rendering.skills.map(skillInfo),
		});
	}

	if (url.pathname === "/themes") {
		return send(response, 200, {
			themes: rendering.themes.map(themeInfo),
		});
	}

	// Projects are directories: the registry and its metadata live with the project itself.
	if (url.pathname === "/projects") {
		if (request.method === "GET")
			return send(
				response,
				200,
				{ projects: await rendering.projects(user.id) },
				request,
			);
		if (request.method === "POST") {
			try {
				const body = await readJson(request);
				if (typeof body.name !== "string")
					return send(response, 400, { error: "缺少项目名称" }, request);
				return send(
					response,
					201,
					await rendering.createProject(body.name, user.id),
					request,
				);
			} catch (error) {
				return send(
					response,
					409,
					{ error: error instanceof Error ? error.message : String(error) },
					request,
				);
			}
		}
		return send(response, 405, { error: "不支持的请求方法" }, request);
	}

	if (
		(parts[0] === "projects" || parts[0] === "threads") &&
		parts[1] !== undefined &&
		parts.length === 2 &&
		(request.method === "PATCH" || request.method === "DELETE")
	) {
		try {
			const id = decodeURIComponent(parts[1]);
			if (parts[0] === "projects") {
				if (request.method === "DELETE")
					return send(
						response,
						200,
						await rendering.deleteProject(id, user.id),
						request,
					);
				const body = await readJson(request);
				const name = typeof body.name === "string" ? body.name : undefined;
				const pinned =
					typeof body.pinned === "boolean" ? body.pinned : undefined;
				if (name === undefined && pinned === undefined)
					return send(
						response,
						400,
						{ error: "请提供要修改的项目字段" },
						request,
					);
				return send(
					response,
					200,
					await rendering.updateProject(
						id,
						{
							...(name === undefined ? {} : { name }),
							...(pinned === undefined ? {} : { pinned }),
						},
						user.id,
					),
					request,
				);
			}
			if (request.method === "DELETE")
				return send(
					response,
					200,
					await rendering.deleteThread(id, user.id),
					request,
				);
			const body = await readJson(request);
			const title =
				body.title === null || typeof body.title === "string"
					? body.title
					: undefined;
			const pinned = typeof body.pinned === "boolean" ? body.pinned : undefined;
			if (title === undefined && pinned === undefined)
				return send(
					response,
					400,
					{ error: "请提供要修改的会话字段" },
					request,
				);
			return send(
				response,
				200,
				await rendering.updateThread(
					id,
					{
						...(title === undefined ? {} : { title }),
						...(pinned === undefined ? {} : { pinned }),
					},
					user.id,
				),
				request,
			);
		} catch (error) {
			if (error instanceof SyntaxError)
				return send(response, 400, { error: "请求体不是合法 JSON" }, request);
			const message = error instanceof Error ? error.message : String(error);
			return send(
				response,
				message.includes("不存在") ? 404 : 409,
				{ error: message },
				request,
			);
		}
	}

	if (url.pathname === "/runs" && request.method === "POST") {
		return streamRun(rendering, request, response, user);
	}

	if (url.pathname === "/runs" && request.method === "GET") {
		const limit = Number(url.searchParams.get("limit") ?? 20);
		return send(response, 200, {
			runs: rendering.history(Number.isFinite(limit) ? limit : 20, user.id),
		});
	}

	if (url.pathname === "/runs/active" && request.method === "GET") {
		return send(response, 200, { runs: rendering.activeRuns(user.id) });
	}

	if (
		parts[0] === "runs" &&
		parts[1] &&
		parts[2] === "cancel" &&
		parts.length === 3 &&
		request.method === "POST"
	) {
		return rendering.cancel(parts[1], user.id)
			? send(response, 202, { ok: true }, request)
			: send(
					response,
					409,
					{ error: "当前服务没有持有这个任务，无法请求停止。" },
					request,
				);
	}

	if (
		parts[0] === "runs" &&
		parts[1] &&
		parts[2] === "resume" &&
		parts.length === 3 &&
		request.method === "POST"
	) {
		try {
			const handle = await rendering.resume(parts[1], user.id);
			void (async () => {
				for await (const event of handle.events) void event;
			})();
			void handle.result.catch(() => undefined);
			return send(response, 202, { id: handle.id }, request);
		} catch (error) {
			return send(
				response,
				409,
				{ error: error instanceof Error ? error.message : String(error) },
				request,
			);
		}
	}

	if (
		parts[0] === "runs" &&
		parts[1] &&
		parts[2] === "remove-execution-limits" &&
		parts.length === 3 &&
		request.method === "POST"
	) {
		try {
			if (!(await rendering.load(parts[1], user.id)))
				throw new Error("任务不存在");
			await rendering.removeExecutionLimits(parts[1]);
			return send(response, 200, { ok: true }, request);
		} catch (error) {
			return send(
				response,
				409,
				{ error: error instanceof Error ? error.message : String(error) },
				request,
			);
		}
	}

	// Answer a running question: POST /runs/:id/answers { answers: {...} }
	if (
		parts[0] === "runs" &&
		parts[1] !== undefined &&
		parts[2] === "answers" &&
		request.method === "POST"
	) {
		const runId = parts[1];
		if (!(await rendering.load(runId, user.id)))
			return send(response, 404, { error: "not found" }, request);
		const body = await readJson(request);
		const answers = body.answers;

		if (typeof answers !== "object" || answers === null) {
			return send(response, 400, { error: "answers 必须是对象" }, request);
		}

		const normalized = Object.fromEntries(
			Object.entries(answers as Record<string, unknown>).map(([key, value]) => [
				key,
				String(value),
			]),
		);
		const formId = typeof body.formId === "string" ? body.formId : undefined;
		const problem = rendering.validateAnswer(runId, normalized, formId);
		if (problem)
			return send(
				response,
				problem.code === "INVALID_ANSWER" ? 422 : 409,
				{ error: problem.message, code: problem.code },
				request,
			);
		const accepted = rendering.answer(runId, normalized, formId);

		return accepted
			? send(response, 202, { ok: true }, request)
			: send(response, 409, { error: "该运行没有待回答的问题" }, request);
	}

	// Reconnect: replay persisted events after `Last-Event-ID` (or ?since=) and keep polling.
	// Works from any worker because events live in the database, not in the process.
	if (
		parts[0] === "runs" &&
		parts[1] !== undefined &&
		parts[2] === "events" &&
		parts.length === 3 &&
		request.method === "GET"
	) {
		const id = parts[1];
		if (rendering.status(id, user.id) === undefined)
			return send(response, 404, { error: "not found" }, request);
		const header = request.headers["last-event-id"];
		const raw = Array.isArray(header) ? header[0] : header;
		const cursorParam = raw ?? url.searchParams.get("since");
		// Stored sequence numbers start at 0, so an absent cursor means -1 (everything).
		const since =
			cursorParam === null || cursorParam === "" ? -1 : Number(cursorParam);
		let cursor = Number.isFinite(since) ? Math.max(-1, Math.floor(since)) : -1;
		const sse = openSse(response, request);
		let closed = false;
		let idle = 0;
		response.on("close", () => {
			closed = true;
		});
		while (!closed) {
			const page = rendering.eventsSince(id, cursor, 500);
			for (const { seq, event } of page) {
				cursor = seq;
				await sse.write(event, seq);
			}
			const status = rendering.status(id, user.id);
			if (status === undefined) break;
			if (page.length === 0 && ["done", "failed", "cancelled"].includes(status))
				break;
			if (page.length === 0) {
				idle += 1;
				if (idle % 60 === 0) sse.comment("keep-alive");
				await delay(500);
			}
		}
		sse.close();
		return;
	}

	if (
		parts[0] === "runs" &&
		parts[1] !== undefined &&
		parts.length === 2 &&
		request.method === "GET"
	) {
		const found = await rendering.load(parts[1], user.id);
		return found
			? send(response, 200, found)
			: send(response, 404, { error: "not found" });
	}

	return send(response, 404, { error: "not found" });
}

/** Deltas may be dropped under backpressure; every persisted event still goes out. */
const SSE_BACKLOG_BYTES = 256 * 1024;

function typeOf(value: unknown): string | undefined {
	if (typeof value !== "object" || value === null || !("type" in value))
		return undefined;
	const { type } = value as { type: unknown };
	return typeof type === "string" ? type : undefined;
}

interface SseWriter {
	write(value: unknown, id?: number): Promise<void>;
	/** A comment frame keeps a long replay alive through idle proxies. */
	comment(value: string): void;
	close(): void;
}

/** One SSE connection: frames, backpressure and the live-only delta policy live here. */
function openSse(
	response: ServerResponse,
	request: IncomingMessage,
): SseWriter {
	response.writeHead(200, {
		"content-type": "text/event-stream; charset=utf-8",
		"cache-control": "no-cache",
		connection: "keep-alive",
		"access-control-allow-origin": allowedOrigin(request),
	});
	let open = true;
	response.on("close", () => {
		open = false;
	});
	return {
		async write(value, id) {
			if (!open || response.destroyed || response.writableEnded) return;
			// Deltas are live-only (never persisted), so a backed-up socket drops them first instead
			// of letting Node buffer a whole run's tokens in memory.
			if (
				typeOf(value) === "agent:delta" &&
				response.writableLength > SSE_BACKLOG_BYTES
			)
				return;
			const frame = `${id === undefined ? "" : `id: ${id}\n`}data: ${JSON.stringify(value)}\n\n`;
			if (response.write(frame)) return;
			await drained(response);
		},
		close() {
			if (!response.writableEnded) response.end();
		},
		/** A comment frame keeps an idle live or replay stream alive through proxies. */
		comment(value) {
			if (!open || response.destroyed || response.writableEnded) return;
			response.write(`: ${value}\n\n`);
		},
	};
}

/** Resolve on drain, or on close: a disconnected client never emits drain again. */
function drained(response: ServerResponse): Promise<void> {
	return new Promise((resolve) => {
		const done = () => {
			response.off("drain", done);
			response.off("close", done);
			resolve();
		};
		response.on("drain", done);
		response.on("close", done);
	});
}

async function streamRun(
	rendering: Rendering,
	request: IncomingMessage,
	response: ServerResponse,
	user: { readonly id: string },
): Promise<void> {
	const body = await readJson(request);
	const input = typeof body.input === "string" ? body.input.trim() : "";
	if (input.length === 0)
		return send(response, 400, { error: "input 不能为空" });
	const parsed = taskOptionsSchema.safeParse(body.options ?? {});
	if (!parsed.success)
		return send(response, 400, { error: "任务选项格式不正确" });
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
			return send(response, 400, { error: error.message });
		throw error;
	}

	// The connection only subscribes; the service owns the run, so a page refresh never cancels it.
	const settled = handle.result.then(
		(outcome) => ({ outcome }),
		(error: unknown) => ({ error }),
	);
	const sse = openSse(response, request);
	await sse.write({ type: "run:id", id: handle.id });

	// A model turn can stay silent for minutes; proxies and fetch clients drop an idle stream.
	const keepAlive = setInterval(() => sse.comment("keep-alive"), 30_000);
	keepAlive.unref();
	try {
		for await (const event of handle.events) {
			await sse.write(event, event.seq);
		}
	} finally {
		clearInterval(keepAlive);
	}

	const result = await settled;
	if ("error" in result) throw result.error;
	const outcome = result.outcome;
	await sse.write({ type: "result", id: outcome.id, files: outcome.files });
	sse.close();
}
