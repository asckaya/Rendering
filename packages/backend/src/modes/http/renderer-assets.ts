import type { IncomingMessage, ServerResponse } from "node:http";
import compression from "@polka/compression";
import sirv from "sirv";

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
	"attachments",
	"import",
]);

/** Below this, the encoding header costs more than the saved bytes. */
const MIN_BYTES = 1024;

/**
 * Serves the built renderer and reports whether it answered.
 *
 * `false` means "not mine": an API path, or a request with an extension that matches no file, so
 * the API router can answer it instead. The shell is the SPA fallback, and only the shell
 * revalidates — hashed assets stay immutable.
 */
export function serveRenderer(
	root: string,
): (request: IncomingMessage, response: ServerResponse) => Promise<boolean> {
	const assets = sirv(root, {
		etag: true,
		immutable: true,
		maxAge: 31536000,
		single: true,
		gzip: true,
		brotli: true,
		setHeaders(response, pathname) {
			if (pathname === "/" || pathname === "/index.html")
				response.setHeader("cache-control", "no-store");
		},
	});
	const encode = compression({ threshold: MIN_BYTES, brotli: true });

	return (request, response) => {
		const pathname = new URL(request.url ?? "/", "http://renderer.localhost")
			.pathname;
		if (isApiPath(pathname)) return Promise.resolve(false);
		return new Promise((resolve, reject) => {
			response.once("finish", () => resolve(true));
			encode(request, response, (error?: unknown) => {
				if (error) {
					reject(error);
					return;
				}
				assets(request, response, () => resolve(false));
			});
		});
	};
}

function isApiPath(pathname: string): boolean {
	const [first] = pathname.split("/").filter((part) => part.length > 0);
	return first !== undefined && (first === "api" || API_ROOTS.has(first));
}
