import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { getRequestListener } from "@hono/node-server";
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
	const app = createApp({ rendering, auth, settings, library });
	const api = getRequestListener(app.fetch);
	const server = createServer((request, response) => {
		// The browser client prefixes every call with /api; the routes themselves do not.
		const apiRequest = request.url?.startsWith("/api/") === true;
		if (apiRequest && request.url) request.url = request.url.slice(4);
		// The built client owns every non-API GET, except sandboxed previews, which are
		// capability URLs answered by the API. sirv keeps precompressed twins; Hono never
		// re-encodes them.
		if (
			!apiRequest &&
			renderer !== undefined &&
			(request.method === "GET" || request.method === "HEAD") &&
			previewTarget(request) === undefined
		) {
			void renderer(request, response).then((served) => {
				if (!served) void api(request, response);
			});
			return;
		}
		void api(request, response);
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
