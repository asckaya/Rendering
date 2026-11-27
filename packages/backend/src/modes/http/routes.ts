import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname, join, relative } from "node:path";
import { ExpertProfileError } from "../../core/config/expert-profile";
import { CAPABILITIES, capabilitySummary } from "../../core/run/capabilities";
import { slugify } from "../../core/run/project";
import { loadWorkflowSpecs } from "../../core/run/workflow-spec";
import {
	ArtifactAccessError,
	projectPreviewKey,
} from "../../services/artifact-service";
import type { Rendering } from "../../services/rendering-service";
import {
	type createSettingsService,
	SettingsError,
} from "../../services/settings-service";
import {
	LibraryError,
	type SkillLibraryService,
} from "../../services/skill-library-service";
import {
	TaskOptionsError,
	taskOptionsSchema,
} from "../../services/task-options";
import { authorized } from "./auth";
import { cors, readJson, send, sendFile } from "./respond";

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
	token: string,
	settings?: ReturnType<typeof createSettingsService>,
	library?: SkillLibraryService,
): Promise<void> {
	cors(response, request);
	if (request.method === "OPTIONS") return send(response, 204, undefined);

	const url = new URL(request.url ?? "/", "http://localhost");
	const parts = url.pathname.split("/").filter((part) => part.length > 0);
	if (
		(parts[0] === "runs" || parts[0] === "projects") &&
		parts[1] &&
		parts[2] === "artifacts" &&
		request.method === "GET"
	) {
		try {
			const id = decodeURIComponent(parts[1]);
			const scope = parts[0];
			if (parts.length > 3) {
				const name = parts.slice(3).map(decodeURIComponent).join("/");
				const data =
					scope === "runs"
						? await rendering.artifacts.readRun(id, name)
						: await rendering.artifacts.readProject(id, name);
				return sendFile(response, name, data, request);
			}
			const manifest =
				scope === "runs"
					? await rendering.artifacts.runManifest(id)
					: await rendering.artifacts.projectManifest(id);
			const host = scope === "runs" ? id : `project-${projectPreviewKey(id)}`;
			return send(
				response,
				200,
				{
					...manifest,
					...(manifest.previewEntry
						? {
								previewUrl: `http://${host}.localhost:${request.socket.localPort}/${manifest.previewEntry}`,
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

	// Writes require the token; reads stay open for local tooling and debugging.
	const mutating = ["POST", "PUT", "DELETE"].includes(request.method ?? "");
	if (mutating && !authorized(request, token)) {
		return send(
			response,
			401,
			{
				error: "需要令牌",
				hint: "把 .rendering/server-token 的内容放进 Authorization: Bearer <token>",
			},
			request,
		);
	}

	if (url.pathname === "/health") {
		return send(response, 200, { ok: true, skills: rendering.skills.length });
	}
	if (parts[0] === "library") {
		if (!library)
			return send(response, 503, { error: "技能库暂不可用" }, request);
		if (!authorized(request, token))
			return send(response, 401, { error: "需要令牌" }, request);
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
		if (!authorized(request, token))
			return send(response, 401, { error: "需要令牌" }, request);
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
		const target = join(root, ".rendering", "imports", `${name}.json`);
		await mkdir(dirname(target), { recursive: true });
		await writeFile(target, bytes, "utf8");
		return relative(root, target);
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
			const body = await readJson(request);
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

	// The renderer bootstraps with this once per page load; it is the same token writes already require.
	if (url.pathname === "/session") {
		return send(response, 200, { token }, request);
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
		if (!authorized(request, token))
			return send(response, 401, { error: "需要令牌" }, request);
		try {
			if (url.pathname === "/experts")
				return send(
					response,
					200,
					{
						experts: rendering.experts.map((expert) => ({
							id: expert.id,
							title: expert.title,
							brief: expert.brief,
							instructions: expert.instructions ?? null,
							model: expert.model ?? null,
							skills: expert.skills,
							mcp: expert.mcp,
						})),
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
			skills: rendering.skills.map((skill) => ({
				name: skill.meta.name,
				description: skill.meta.description,
			})),
		});
	}

	if (url.pathname === "/themes") {
		return send(response, 200, {
			themes: rendering.themes.map((theme) => ({
				id: theme.id,
				name: theme.name,
			})),
		});
	}

	if (url.pathname === "/runs" && request.method === "POST") {
		return streamRun(rendering, request, response);
	}

	if (url.pathname === "/runs" && request.method === "GET") {
		const limit = Number(url.searchParams.get("limit") ?? 20);
		return send(response, 200, {
			runs: rendering.history(Number.isFinite(limit) ? limit : 20),
		});
	}

	if (url.pathname === "/runs/active" && request.method === "GET") {
		return send(response, 200, { runs: rendering.activeRuns() });
	}

	if (
		parts[0] === "runs" &&
		parts[1] &&
		parts[2] === "cancel" &&
		parts.length === 3 &&
		request.method === "POST"
	) {
		return rendering.cancel(parts[1])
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
			const handle = await rendering.resume(parts[1]);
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

	if (
		parts[0] === "runs" &&
		parts[1] !== undefined &&
		parts.length === 2 &&
		request.method === "GET"
	) {
		const found = await rendering.load(parts[1]);
		return found
			? send(response, 200, found)
			: send(response, 404, { error: "not found" });
	}

	return send(response, 404, { error: "not found" });
}

async function streamRun(
	rendering: Rendering,
	request: IncomingMessage,
	response: ServerResponse,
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
		handle = rendering.run(input, { project, task: parsed.data });
	} catch (error) {
		if (error instanceof TaskOptionsError)
			return send(response, 400, { error: error.message });
		throw error;
	}

	response.writeHead(200, {
		"content-type": "text/event-stream; charset=utf-8",
		"cache-control": "no-cache",
		connection: "keep-alive",
		"access-control-allow-origin": "*",
	});

	// The connection only subscribes; the service owns the run, so a page refresh never cancels it.
	const emit = (value: unknown) => {
		if (!response.destroyed && !response.writableEnded)
			response.write(`data: ${JSON.stringify(value)}\n\n`);
	};
	const settled = handle.result.then(
		(outcome) => ({ outcome }),
		(error: unknown) => ({ error }),
	);
	emit({ type: "run:id", id: handle.id });

	for await (const event of handle.events) {
		emit(event);
	}

	const result = await settled;
	if ("error" in result) throw result.error;
	const outcome = result.outcome;
	emit({ type: "result", id: outcome.id, files: outcome.files });
	response.end();
}
