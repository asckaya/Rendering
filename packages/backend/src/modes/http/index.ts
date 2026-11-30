import { readFile } from "node:fs/promises";
import {
	createServer,
	type IncomingMessage,
	type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join, resolve, sep } from "node:path";
import { openDatabase } from "../../core/run/database.ts";
import { SqliteRunStore } from "../../core/run/sqlite-run-store.ts";
import { previewHeaders } from "../../services/artifact-service.ts";
import { createRendering } from "../../services/rendering-service.ts";
import { createSettingsService } from "../../services/settings-service.ts";
import { createSkillLibraryService } from "../../services/skill-library-service.ts";
import { mimeOf } from "../../utils/mime.ts";
import { issueToken } from "./auth.ts";
import { allowedOrigin, HttpError } from "./respond.ts";
import { route } from "./routes.ts";

export interface ServeOptions {
	/** Configuration already resolved by loadConfig. */
	readonly config: import("../../core/config/spec.ts").RenderingConfig;
	readonly port?: number;
	readonly host?: string;
	/** Built renderer to host at `/`; absent while the client is loaded another way. */
	readonly rendererDir?: string;
}

/** Backend roots; a renderer must never answer these, even without the `/api` prefix. */
const API_ROOTS = new Set([
	"health",
	"session",
	"capabilities",
	"settings",
	"experts",
	"skills",
	"workflows",
	"themes",
	"library",
	"runs",
	"projects",
]);

/**
 * Static renderer with SPA fallback: unknown paths return index.html so client routing works.
 * Returns false when the request is not a renderer request, leaving API routes untouched.
 */
async function serveRenderer(
	root: string,
	request: IncomingMessage,
	response: ServerResponse,
): Promise<boolean> {
	const pathname = decodeURIComponent(
		new URL(request.url ?? "/", "http://renderer.localhost").pathname,
	);
	const [first] = pathname.split("/").filter((part) => part.length > 0);
	if (first !== undefined && (first === "api" || API_ROOTS.has(first)))
		return false;

	const resolved = resolve(root, `.${pathname}`);
	const inside = resolved === root || resolved.startsWith(`${root}${sep}`);
	const file =
		inside && extname(resolved) !== "" ? resolved : join(root, "index.html");
	const data = await readFile(file).catch(() => undefined);
	if (data === undefined) return false;

	response.writeHead(200, {
		"content-type": mimeOf(file),
		"cache-control":
			extname(file) === ".html"
				? "no-store"
				: "public, max-age=31536000, immutable",
	});
	response.end(data);
	return true;
}

/** HTTP transport for the web renderer and the Electron renderer. */
export async function serve(options: ServeOptions) {
	const store = new SqliteRunStore(openDatabase(options.config.databasePath));
	const rendering = await createRendering({ config: options.config, store });
	const settings = createSettingsService(rendering);
	const library = createSkillLibraryService(rendering);
	// The token stops web pages from driving this service. It is not a boundary against local
	// processes: they can read the workspace and the token file anyway.
	const token = issueToken(options.config.workspaceRoot);

	const host = options.host ?? "127.0.0.1";
	const port = options.port ?? 8787;
	const rendererDir = options.rendererDir;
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
		if (request.url?.startsWith("/api/")) request.url = request.url.slice(4);
		const preview = /^([a-z0-9_-]+)\.localhost(?::\d+)?$/.exec(
			request.headers.host ?? "",
		);
		const previewHost = preview?.[1];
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
						decodeURIComponent(pathname.slice(1)) || "page.html",
					);
					response.writeHead(
						200,
						previewHeaders(
							resource.name,
							`http://${previewHost}.localhost:${request.socket.localPort}`,
							resource.immutable,
							allowedOrigin(request),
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
		if (rendererDir !== undefined && request.method === "GET") {
			void serveRenderer(rendererDir, request, response).then((served) => {
				if (served) return;
				route(rendering, request, response, token, settings, library).catch(
					(error: unknown) => fail(request, response, error),
				);
			});
			return;
		}
		route(rendering, request, response, token, settings, library).catch(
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
