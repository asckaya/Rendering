import { readFile } from "node:fs/promises";
import {
	createServer,
	type IncomingMessage,
	type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join, resolve, sep } from "node:path";
import { openDatabase } from "../../core/run/database";
import { SqliteRunStore } from "../../core/run/sqlite-run-store";
import { previewHeaders } from "../../services/artifact-service";
import { createRendering } from "../../services/rendering-service";
import { createSettingsService } from "../../services/settings-service";
import { createSkillLibraryService } from "../../services/skill-library-service";
import { issueToken } from "./auth";
import { route } from "./routes";

export interface ServeOptions {
	/** Configuration already resolved by loadConfig. */
	readonly config: import("../../core/config/spec").RenderingConfig;
	readonly port?: number;
	readonly host?: string;
	/** Built renderer to host at `/`; absent while the client is loaded another way. */
	readonly rendererDir?: string;
}

const MIME: Record<string, string> = {
	".html": "text/html; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".svg": "image/svg+xml",
	".json": "application/json; charset=utf-8",
	".woff2": "font/woff2",
	".png": "image/png",
	".jpg": "image/jpeg",
	".webp": "image/webp",
	".ico": "image/x-icon",
};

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
		"content-type": MIME[extname(file)] ?? "application/octet-stream",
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
	// Writes need the token: any local process can reach localhost, so leaving them open means no boundary at all.
	const token = issueToken(options.config.workspaceRoot);

	const host = options.host ?? "127.0.0.1";
	const port = options.port ?? 8787;
	const rendererDir = options.rendererDir;
	const fail = (response: ServerResponse, error: unknown) => {
		if (response.headersSent) {
			response.end();
			return;
		}
		response.writeHead(500, {
			"content-type": "application/json; charset=utf-8",
		});
		response.end(
			JSON.stringify({
				error: error instanceof Error ? error.message : String(error),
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
						),
					);
					response.end(request.method === "HEAD" ? undefined : resource.data);
				} catch (error) {
					const failure = error as { status?: number; message: string };
					response
						.writeHead(failure.status ?? 500, {
							"content-type": "text/plain; charset=utf-8",
							"access-control-allow-origin": "*",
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
					(error: unknown) => fail(response, error),
				);
			});
			return;
		}
		route(rendering, request, response, token, settings, library).catch(
			(error: unknown) => fail(response, error),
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
