import { createUserStore } from "../../core/auth/users.ts";
import { openDatabase } from "../../core/run/database.ts";
import { SqliteRunStore } from "../../core/run/sqlite-run-store.ts";
import { createRendering } from "../../services/rendering-service.ts";
import { createSettingsService } from "../../services/settings-service.ts";
import { createSkillLibraryService } from "../../services/skill-library-service.ts";
import { createAuth, issueToken } from "./auth.ts";
import { serveRenderer } from "./renderer-assets.ts";
import { createApp, previewTarget } from "./routes.ts";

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

function apiRequest(request: Request): Request {
	const url = new URL(request.url);
	url.pathname = url.pathname.slice(4) || "/";
	return new Request(url.toString(), request);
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
	const adminToken = process.env.RENDERING_ADMIN_TOKEN?.trim();
	const ssoHeader = process.env.RENDERING_SSO_HEADER?.trim();
	const ssoSecret = process.env.RENDERING_SSO_SECRET?.trim();
	const ssoAdminHeader = process.env.RENDERING_SSO_ADMIN_HEADER?.trim();
	const trustedProxies = process.env.RENDERING_TRUSTED_PROXIES?.split(",")
		.map((item) => item.trim())
		.filter((item) => item.length > 0);
	const auth = createAuth({
		users,
		workspaceRoot: options.config.workspaceRoot,
		...(adminToken ? { adminToken } : {}),
		...(ssoHeader
			? {
					sso: {
						header: ssoHeader,
						...(process.env.RENDERING_SSO_SECRET_HEADER?.trim()
							? {
									secretHeader: process.env.RENDERING_SSO_SECRET_HEADER.trim(),
								}
							: {}),
						...(ssoSecret ? { secret: ssoSecret } : {}),
						...(ssoAdminHeader ? { adminHeader: ssoAdminHeader } : {}),
						...(ssoAdminHeader
							? {
									adminValue:
										process.env.RENDERING_SSO_ADMIN_VALUE?.trim() || "true",
								}
							: {}),
						...(trustedProxies && trustedProxies.length > 0
							? { trustedProxies }
							: {}),
					},
				}
			: {}),
	});

	const host = options.host ?? "127.0.0.1";
	const port = options.port ?? DEFAULT_PORT;
	const renderer =
		options.rendererDir === undefined
			? undefined
			: await serveRenderer(options.rendererDir);
	const app = createApp({ rendering, auth, settings, library });

	const server = Bun.serve({
		port,
		hostname: host,
		// Long model calls and event streams can stay silent past Bun's default 10 seconds.
		idleTimeout: 0,
		...(process.platform === "linux" && port !== 0 ? { reusePort: true } : {}),
		fetch: (request, bunServer) => {
			const pathname = new URL(request.url).pathname;
			// The browser client prefixes every call with /api; the routes themselves do not.
			const api = pathname.startsWith("/api/");
			const apiInput = api ? apiRequest(request) : request;
			// The built client owns every non-API GET, except sandboxed previews, which are
			// capability URLs answered by the API.
			if (
				!api &&
				renderer !== undefined &&
				(request.method === "GET" || request.method === "HEAD") &&
				previewTarget(request) === undefined
			) {
				const rendered = renderer(request);
				if (rendered !== undefined) return rendered;
			}
			return app.fetch(apiInput, {
				remoteAddress: bunServer.requestIP(request)?.address ?? null,
				localPort: bunServer.port ?? port,
			});
		},
	});

	return {
		url: server.url.origin,
		token,
		async close() {
			const disconnected = server.stop();
			await library.close();
			await rendering.close();
			await disconnected;
		},
	};
}
