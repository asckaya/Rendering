import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { openDatabase } from "../../core/database.ts";
import { SqliteRunStore } from "../../core/sqlite-run-store.ts";
import { previewHeaders } from "../../services/artifact-service.ts";
import { createRendering } from "../../services/rendering-service.ts";
import { createSettingsService } from "../../services/settings-service.ts";
import { createSkillLibraryService } from "../../services/skill-library-service.ts";
import { issueToken } from "./auth.ts";
import { route } from "./routes.ts";

export interface ServeOptions {
	/** Configuration already resolved by loadConfig. */
	readonly config: import("../../core/spec.ts").RenderingConfig;
	readonly port?: number;
	readonly host?: string;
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
	const server = createServer((request, response) => {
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
		route(rendering, request, response, token, settings, library).catch(
			(error: unknown) => {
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
			},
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
