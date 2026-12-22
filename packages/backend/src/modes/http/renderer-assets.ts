import { join } from "node:path";
import { mimeOf } from "../../utils/mime.ts";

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
	"knowledge",
	"runs",
	"projects",
	"attachments",
	"import",
]);

interface Asset {
	readonly body: Uint8Array;
	readonly bytes: number;
	readonly etag: string;
	readonly modified: string;
}

async function collectAssets(root: string): Promise<Map<string, Asset>> {
	const assets = new Map<string, Asset>();
	// Bun's Glob returns platform separators on Windows; URL keys always use `/`.
	const files = [
		...new Bun.Glob("**/*").scanSync({ cwd: root, onlyFiles: true }),
	]
		.map((relative) => relative.replaceAll("\\", "/"))
		.filter(
			(relative) => !relative.split("/").some((part) => part.startsWith(".")),
		);
	await Promise.all(
		files.map(async (relative) => {
			const file = Bun.file(join(root, relative));
			const body = new Uint8Array(await file.arrayBuffer());
			assets.set(`/${relative}`, {
				body,
				bytes: body.byteLength,
				etag: `W/"${body.byteLength}-${file.lastModified}"`,
				modified: new Date(file.lastModified).toUTCString(),
			});
		}),
	);
	return assets;
}

function encodingOrder(accept: string): readonly ("br" | "gzip")[] {
	const encodings: ("br" | "gzip")[] = [];
	if (/(br|brotli)/i.test(accept)) encodings.push("br");
	if (accept.includes("gzip")) encodings.push("gzip");
	return encodings;
}

function hasExtension(pathname: string): boolean {
	const last = pathname.slice(pathname.lastIndexOf("/") + 1);
	return /\.[A-Za-z0-9]+$/u.test(last);
}

function findAsset(
	assets: ReadonlyMap<string, Asset>,
	pathname: string,
	encodings: readonly ("br" | "gzip")[],
): { path: string; asset: Asset; encoding?: "br" | "gzip" } | undefined {
	for (const encoding of encodings) {
		const path = `${pathname}${encoding === "br" ? ".br" : ".gz"}`;
		const asset = assets.get(path);
		if (asset !== undefined) return { path, asset, encoding };
	}
	const path = pathname;
	const asset = assets.get(path);
	return asset === undefined ? undefined : { path, asset };
}

/**
 * Serves the built renderer and returns its response, or `undefined` for a request the API owns.
 *
 * The client build writes a `.br` and a `.gz` next to every text asset, so the cost of
 * compression is paid once at build time instead of on every request. The shell is the SPA
 * fallback, and only the shell revalidates — hashed assets stay immutable.
 */
export async function serveRenderer(
	root: string,
): Promise<(request: Request) => Response | undefined> {
	// The client build is a few megabytes, so keeping it in memory beats a file syscall per request.
	const assets = await collectAssets(root);

	return (request) => {
		const pathname = new URL(request.url).pathname;
		if (isApiPath(pathname)) return undefined;

		let decoded: string;
		try {
			decoded = decodeURIComponent(pathname);
		} catch {
			decoded = pathname;
		}
		if (
			decoded.includes("\0") ||
			decoded.split("/").some((part) => part === ".." || part.startsWith("."))
		) {
			return undefined;
		}

		// Ranges slice identity bytes; a partial compressed stream would not decode.
		const encodings =
			request.headers.get("range") === null
				? encodingOrder(request.headers.get("accept-encoding") ?? "")
				: [];
		let found = findAsset(assets, decoded, encodings);
		if (found === undefined && !hasExtension(decoded)) {
			found = findAsset(assets, "/index.html", encodings);
		}
		if (found === undefined) return undefined;

		const shell =
			found.path === "/index.html" ||
			found.path === "/index.html.br" ||
			found.path === "/index.html.gz";
		const mimePath =
			found.encoding === undefined
				? found.path
				: found.path.replace(found.encoding === "br" ? /\.br$/u : /\.gz$/u, "");
		const headers = new Headers({
			"content-type": mimeOf(mimePath),
			"content-length": String(found.asset.bytes),
			etag: found.asset.etag,
			"last-modified": found.asset.modified,
			"cache-control": shell ? "no-store" : "public,max-age=31536000,immutable",
			vary: "Accept-Encoding",
		});
		if (found.encoding !== undefined) {
			headers.set("content-encoding", found.encoding);
		}
		if (request.headers.get("if-none-match") === found.asset.etag) {
			return new Response(null, { status: 304, headers });
		}

		const range = request.headers.get("range");
		if (range !== null) {
			const match = /^bytes=(\d*)-(\d*)$/u.exec(range);
			if (match === null) {
				return new Response(null, {
					status: 416,
					headers: { "content-range": `bytes */${found.asset.bytes}` },
				});
			}
			const start = match[1] === "" ? Number.NaN : Number(match[1]);
			const end = match[2] === "" ? found.asset.bytes - 1 : Number(match[2]);
			if (!Number.isFinite(start) || start >= found.asset.bytes) {
				return new Response(null, {
					status: 416,
					headers: { "content-range": `bytes */${found.asset.bytes}` },
				});
			}
			const last = Math.min(
				Number.isFinite(end) ? end : found.asset.bytes - 1,
				found.asset.bytes - 1,
			);
			if (last < start) {
				return new Response(null, {
					status: 416,
					headers: { "content-range": `bytes */${found.asset.bytes}` },
				});
			}
			headers.set("accept-ranges", "bytes");
			headers.set(
				"content-range",
				`bytes ${start}-${last}/${found.asset.bytes}`,
			);
			headers.set("content-length", String(last - start + 1));
			return new Response(
				request.method === "HEAD"
					? null
					: found.asset.body.subarray(start, last + 1),
				{ status: 206, headers },
			);
		}

		return new Response(request.method === "HEAD" ? null : found.asset.body, {
			status: 200,
			headers,
		});
	};
}

function isApiPath(pathname: string): boolean {
	const [first] = pathname.split("/").filter((part) => part.length > 0);
	return first !== undefined && (first === "api" || API_ROOTS.has(first));
}
