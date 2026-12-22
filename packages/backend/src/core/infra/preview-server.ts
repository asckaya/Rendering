import { realpathSync } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { join, sep } from "node:path";
import { isMissingPath } from "../../utils/errors.ts";
import { mimeOf } from "../../utils/mime.ts";

const policy = [
	"default-src 'self'",
	"script-src 'self' 'unsafe-inline'",
	"style-src 'self' 'unsafe-inline'",
	"font-src 'self' data:",
	"img-src 'self' data: blob:",
	"media-src 'self' data: blob:",
	"object-src 'none'",
	"frame-src 'none'",
	"frame-ancestors 'none'",
	"worker-src 'none'",
	"base-uri 'none'",
	"form-action 'self'",
].join("; ");

/** The preview origin contains one output directory, never the workspace or API. */
export function servePreview(workspace: string, directory: string) {
	const root = join(realpathSync.native(workspace), directory);
	const headers = { "x-rendering-preview": crypto.randomUUID() };
	const server = Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		async fetch(request) {
			const url = new URL(request.url);
			if (
				request.headers.get("x-rendering-preview") !==
					headers["x-rendering-preview"] ||
				url.origin !== server.url.origin ||
				!["GET", "HEAD"].includes(request.method)
			)
				return new Response(null, { status: 403 });
			let path: string;
			try {
				path = decodeURIComponent(url.pathname);
			} catch {
				return new Response(null, { status: 400 });
			}
			if (
				path.includes("\0") ||
				path.split("/").some((part) => part.startsWith("."))
			)
				return new Response(null, { status: 403 });
			const file = join(root, path === "/" ? "index.html" : path);
			try {
				if (!file.startsWith(root + sep) || (await realpath(file)) !== file)
					return new Response(null, { status: 403 });
				const info = await stat(file);
				if (!info.isFile() || info.nlink !== 1)
					return new Response(null, { status: 403 });
			} catch (error) {
				if (isMissingPath(error)) return new Response(null, { status: 404 });
				throw error;
			}
			return new Response(Bun.file(file), {
				headers: {
					"content-type": mimeOf(file),
					"content-security-policy": policy,
					"cache-control": "no-store",
					"x-content-type-options": "nosniff",
					"referrer-policy": "no-referrer",
				},
			});
		},
	});
	return { url: server.url.origin, headers, close: () => server.stop(true) };
}
