import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { z } from "zod";
import { loadConfig } from "../src/config.ts";
import { openDatabase } from "../src/core/run/database.ts";
import { SqliteRunStore } from "../src/core/run/sqlite-run-store.ts";
import { serve } from "../src/modes/http/index.ts";

let root: string;
let server: Awaited<ReturnType<typeof serve>>;

beforeEach(async () => {
	root = await mkdtemp(join(tmpdir(), "rendering-renderer-"));
	const renderer = join(root, "apps/web/dist");
	await mkdir(join(renderer, "assets"), { recursive: true });
	await writeFile(join(renderer, "index.html"), "<!doctype html><div id=root>");
	await writeFile(join(renderer, "assets/app.js"), "console.log(1)");
	const big = "console.log(1);".repeat(400);
	await writeFile(join(renderer, "assets/big.js"), big);
	// The client build writes the compressed twins; the server never encodes on the fly.
	await writeFile(join(renderer, "assets/big.js.gz"), gzipSync(big));
	await writeFile(join(renderer, "assets/big.js.br"), brotliCompressSync(big));
	const config = await loadConfig({ cwd: root, root, values: { experts: [] } });
	server = await serve({ config, port: 0, rendererDir: renderer });
});

afterEach(async () => {
	await server.close();
	await rm(root, { recursive: true, force: true });
});

describe("renderer hosting", () => {
	it("serves a sandboxed preview and relative assets through the workbench API path", async () => {
		const config = await loadConfig({
			cwd: root,
			root,
			values: { experts: [] },
		});
		const store = new SqliteRunStore(openDatabase(config.databasePath));
		const id = "preview-contract";
		store.create({
			id,
			project: "demo",
			input: "page",
			workflow: "page",
			startedAt: Date.now(),
			status: "done",
		});
		const directory = join(root, ".rendering/runs", id);
		const files = [
			{
				name: "page.html",
				kind: "html",
				text: '<h1>Current delivery</h1><script src="assets/app.js"></script>',
			},
			{
				name: "app/assets/app.js",
				kind: "asset",
				text: "window.previewReady = true",
			},
		];
		await mkdir(join(directory, "artifacts/app/assets"), { recursive: true });
		for (const file of files)
			await writeFile(join(directory, "artifacts", file.name), file.text);
		await writeFile(
			join(directory, "delivery.json"),
			JSON.stringify({
				version: 1,
				runId: id,
				resourceRoot: "app",
				files: files.map((file) => ({
					name: file.name,
					kind: file.kind,
					bytes: Buffer.byteLength(file.text),
					sha256: createHash("sha256").update(file.text).digest("hex"),
				})),
			}),
		);
		store.addArtifacts(
			id,
			files.map((file) => ({
				name: file.name,
				kind: file.kind,
				bytes: Buffer.byteLength(file.text),
				path: join(directory, "artifacts", file.name),
			})),
		);
		store.close();
		for (const prefix of ["", "/api"]) {
			const base = `${server.url}${prefix}/preview/${id}/`;
			const document = await fetch(`${base}page.html`);
			expect(document.status).toBe(200);
			expect(document.headers.get("content-security-policy")).toContain(
				"sandbox allow-scripts;",
			);
			expect(await document.text()).toContain("Current delivery");
			const script = await fetch(`${base}assets/app.js`);
			expect(script.status).toBe(200);
			expect(await script.text()).toBe("window.previewReady = true");
			const module = await fetch(`${base}assets/app.js`, {
				headers: { Origin: "null" },
			});
			expect(module.headers.get("access-control-allow-origin")).toBe("null");
			expect(module.headers.get("vary")).toBe("Origin");
			const api = await fetch(`${server.url}/api/session`, {
				headers: { Origin: "null" },
			});
			expect(api.headers.get("access-control-allow-origin")).not.toBe("null");
			const traversal = await fetch(`${base}..%2f..%2fdelivery.json`);
			expect(traversal.status).toBe(400);
		}
	});

	it("serves attachment metadata as JSON instead of the SPA shell", async () => {
		const headers = {
			Authorization: `Bearer ${server.token}`,
			"Content-Type": "application/json",
		};
		const upload = await fetch(`${server.url}/api/attachments`, {
			method: "POST",
			headers,
			body: JSON.stringify({
				name: "reference.html",
				content: Buffer.from(
					"<h1>航班参考</h1><script>bad()</script>",
				).toString("base64"),
			}),
		});
		expect(upload.status).toBe(201);
		const saved = z.object({ id: z.string() }).parse(await upload.json());
		for (const prefix of ["", "/api"]) {
			const response = await fetch(
				`${server.url}${prefix}/attachments/${saved.id}`,
				{ headers },
			);
			expect(response.headers.get("content-type")).toContain(
				"application/json",
			);
			const metadata = z
				.object({ name: z.string(), preview: z.string() })
				.parse(await response.json());
			expect(metadata.name).toBe("reference.html");
			expect(metadata.preview).toContain("航班参考");
			expect(metadata.preview).not.toContain("bad()");
		}
		const unauthorized = await fetch(`${server.url}/attachments/${saved.id}`, {
			headers: { host: "untrusted.example" },
		});
		expect(unauthorized.status).toBe(401);
	});
	it("serves the shell, assets and a client route fallback", async () => {
		expect(await (await fetch(`${server.url}/`)).text()).toContain("id=root");
		expect(
			(await fetch(`${server.url}/assets/app.js`)).headers.get("content-type"),
		).toContain("text/javascript");
		expect(
			await (await fetch(`${server.url}/studio/settings`)).text(),
		).toContain("id=root");
	});

	it("serves the build's precompressed twins and keeps the shell revalidating", async () => {
		const big = "console.log(1);".repeat(400);
		const gzip = await fetch(`${server.url}/assets/big.js`, {
			headers: { "accept-encoding": "gzip" },
		});
		expect(gzip.headers.get("content-encoding")).toBe("gzip");
		expect(gzip.headers.get("vary")?.toLowerCase()).toBe("accept-encoding");
		expect(gzip.headers.get("content-type")).toContain("text/javascript");
		expect(await gzip.text()).toBe(big);

		const brotli = await fetch(`${server.url}/assets/big.js`, {
			headers: { "accept-encoding": "br" },
		});
		expect(brotli.headers.get("content-encoding")).toBe("br");
		expect(brotli.headers.get("content-type")).toContain("text/javascript");
		expect(await brotli.text()).toBe(big);

		const plain = await fetch(`${server.url}/assets/big.js`, {
			headers: { "accept-encoding": "identity" },
		});
		expect(plain.headers.get("content-encoding")).toBeNull();
		expect(await plain.text()).toBe(big);

		expect((await fetch(`${server.url}/`)).headers.get("cache-control")).toBe(
			"no-store",
		);
		expect(
			(await fetch(`${server.url}/assets/app.js`)).headers.get("cache-control"),
		).toContain("immutable");

		// An asset the build did not precompress is served as it is: no runtime encoder.
		const small = await fetch(`${server.url}/assets/app.js`, {
			headers: { "accept-encoding": "gzip" },
		});
		expect(small.headers.get("content-encoding")).toBeNull();
		expect(await small.text()).toBe("console.log(1)");
	});

	it("answers HEAD, byte ranges and conditional requests from the preloaded build", async () => {
		const head = await fetch(`${server.url}/`, { method: "HEAD" });
		expect(head.status).toBe(200);
		expect(head.headers.get("content-length")).toBe(
			String(Buffer.byteLength("<!doctype html><div id=root>")),
		);
		expect(await head.text()).toBe("");

		const range = await fetch(`${server.url}/assets/big.js`, {
			headers: { range: "bytes=0-9" },
		});
		expect(range.status).toBe(206);
		expect(range.headers.get("content-range")).toBe("bytes 0-9/6000");
		expect(await range.text()).toBe("console.lo");

		const first = await fetch(`${server.url}/assets/app.js`);
		const etag = first.headers.get("etag");
		expect(etag).not.toBeNull();
		const cached = await fetch(`${server.url}/assets/app.js`, {
			headers: { "if-none-match": etag ?? "" },
		});
		expect(cached.status).toBe(304);
		expect(await cached.text()).toBe("");
	});

	it("stores uploaded design tokens where the backend can read them", async () => {
		const response = await fetch(`${server.url}/import/tokens`, {
			method: "POST",
			headers: {
				Authorization: `Bearer ${server.token}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ content: '{"color":{"brand":"#123456"}}' }),
		});
		expect(response.status).toBe(200);
		const body = (await response.json()) as { path: string };

		expect(body.path.startsWith(".rendering/imports/")).toBe(true);
		expect(await readFile(join(root, body.path), "utf8")).toContain("#123456");
	});

	it("rejects content that is not a JSON object", async () => {
		const response = await fetch(`${server.url}/import/tokens`, {
			method: "POST",
			headers: {
				Authorization: `Bearer ${server.token}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ content: "[1,2,3]" }),
		});
		expect(response.status).toBe(400);
	});

	it("leaves the API untouched and hands out the write token once", async () => {
		expect((await fetch(`${server.url}/health`)).status).toBe(200);
		const session = (await (await fetch(`${server.url}/session`)).json()) as {
			token: string;
		};
		expect(session.token).toBe(server.token);
	});
});
