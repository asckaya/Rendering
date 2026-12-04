import {
	createServer,
	type IncomingMessage,
	type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { createUserStore } from "../../core/auth/users.ts";
import { openDatabase } from "../../core/run/database.ts";
import { SqliteRunStore } from "../../core/run/sqlite-run-store.ts";
import { previewHeaders } from "../../services/artifact-service.ts";
import { createRendering } from "../../services/rendering-service.ts";
import { createSettingsService } from "../../services/settings-service.ts";
import { createSkillLibraryService } from "../../services/skill-library-service.ts";
import { createAuth, issueToken } from "./auth.ts";
import { serveRenderer } from "./renderer-assets.ts";
import { allowedOrigin, HttpError } from "./respond.ts";
import { route } from "./routes.ts";

/** The development and single-server default; `--port` overrides it. */
export const DEFAULT_PORT = 8787;

export interface ServeOptions {
	/** Configuration already resolved by loadConfig. */
	readonly config: import("../../core/config/spec.ts").RenderingConfig;
	readonly port?: number;
	readonly host?: string;
	/** Built renderer to host at `/`; absent while the client is loaded another way. */
	readonly rendererDir?: string;
}

/** HTTP transport for the web client and its API. */
export async function serve(options: ServeOptions) {
	const database = openDatabase(options.config.databasePath);
	const store = new SqliteRunStore(database);
	const users = createUserStore(database);
	const rendering = await createRendering({ config: options.config, store });
	const settings = createSettingsService(rendering);
	const library = createSkillLibraryService(rendering);
	// The token stops web pages from driving this service. It is not a boundary against local
	// processes: they can read the workspace and the token file anyway. It belongs to the
	// default user, so a fresh install keeps working without an account.
	const token = issueToken(options.config.workspaceRoot);
	users.ensure("default", token);
	const adminToken = process.env.RENDERING_ADMIN_TOKEN;
	const auth = createAuth({
		users,
		workspaceRoot: options.config.workspaceRoot,
		...(adminToken === undefined ? {} : { adminToken }),
	});

	const host = options.host ?? "127.0.0.1";
	const port = options.port ?? DEFAULT_PORT;
	const renderer =
		options.rendererDir === undefined
			? undefined
			: serveRenderer(options.rendererDir);
	const fail = (
		request: IncomingMessage,
		response: ServerResponse,
		error: unknown,
	) => {
		if (response.headersSent) {
			response.end();
			return;
		}
		const status =
			error instanceof HttpError
				? error.status
				: error instanceof SyntaxError
					? 400
					: 500;
		response.writeHead(status, {
			"content-type": "application/json; charset=utf-8",
			"access-control-allow-origin": allowedOrigin(request),
		});
		response.end(
			JSON.stringify({
				error: error instanceof Error ? error.message : String(error),
				...(error instanceof HttpError ? { code: error.code } : {}),
			}),
		);
	};
	const server = createServer((request, response) => {
		// The browser client prefixes every call with /api; the routes themselves do not.
		const apiRequest = request.url?.startsWith("/api/") === true;
		if (apiRequest && request.url) request.url = request.url.slice(4);
		const preview = /^([a-z0-9_-]+)\.localhost(?::\d+)?$/.exec(
			request.headers.host ?? "",
		);
		const previewPath = /^\/preview\/([a-z0-9_-]+)\/(.*)$/.exec(
			new URL(request.url ?? "/", "http://preview.localhost").pathname,
		);
		const previewHost = preview?.[1] ?? previewPath?.[1];
		if (previewHost) {
			void (async () => {
				if (request.method !== "GET" && request.method !== "HEAD") {
					response.writeHead(405).end();
					return;
				}
				try {
					const pathname = new URL(
						request.url ?? "/",
						"http://preview.localhost",
					).pathname;
					const resource = await rendering.artifacts.previewResource(
						previewHost,
						decodeURIComponent(previewPath?.[2] ?? pathname.slice(1)) ||
							"page.html",
					);
					response.writeHead(
						200,
						previewHeaders(
							resource.name,
							previewPath
								? new URL(request.url ?? "/", `http://${request.headers.host}`)
										.origin
								: `http://${previewHost}.localhost:${request.socket.localPort}`,
							resource.immutable,
							// Sandboxed pages have an opaque origin. Only their capability-addressed
							// preview assets accept it; authenticated API responses never do.
							request.headers.origin === "null"
								? "null"
								: allowedOrigin(request),
						),
					);
					response.end(request.method === "HEAD" ? undefined : resource.data);
				} catch (error) {
					const failure = error as { status?: number; message: string };
					response
						.writeHead(failure.status ?? 500, {
							"content-type": "text/plain; charset=utf-8",
							"access-control-allow-origin": allowedOrigin(request),
						})
						.end(failure.message);
				}
			})();
			return;
		}
		if (
			!apiRequest &&
			renderer !== undefined &&
			(request.method === "GET" || request.method === "HEAD")
		) {
			void renderer(request, response).then((served) => {
				if (served) return;
				route(rendering, request, response, auth, settings, library).catch(
					(error: unknown) => fail(request, response, error),
				);
			});
			return;
		}
		route(rendering, request, response, auth, settings, library).catch(
			(error: unknown) => fail(request, response, error),
		);
	});

	await new Promise<void>((resolve) => {
		server.listen(port, host, resolve);
	});

	return {
		url: `http://${host}:${(server.address() as AddressInfo).port}`,
		token,
		async close() {
			const disconnected = new Promise<void>((resolve, reject) => {
				server.close((error) => (error ? reject(error) : resolve()));
			});
			await library.close();
			await rendering.close();
			await disconnected;
		},
	};
}
