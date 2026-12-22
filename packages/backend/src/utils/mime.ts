const TYPES: Readonly<Record<string, string>> = {
	".pptx":
		"application/vnd.openxmlformats-officedocument.presentationml.presentation",
	".html": "text/html; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".mjs": "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".json": "application/json; charset=utf-8",
	".svg": "image/svg+xml",
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".webp": "image/webp",
	".gif": "image/gif",
	".avif": "image/avif",
	".ico": "image/x-icon",
	".woff": "font/woff",
	".woff2": "font/woff2",
	".ttf": "font/ttf",
	".otf": "font/otf",
	".wasm": "application/wasm",
	".map": "application/json; charset=utf-8",
	".zip": "application/zip",
	".mp4": "video/mp4",
	".webm": "video/webm",
	".md": "text/markdown; charset=utf-8",
	".txt": "text/plain; charset=utf-8",
};

/** One MIME table, shared by HTTP responses and browser checks. */
export function mimeOf(path: string): string {
	const dot = path.lastIndexOf(".");
	const ext = dot === -1 ? "" : path.slice(dot).toLowerCase();
	return TYPES[ext] ?? "application/octet-stream";
}
