import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.ts";
import { serve } from "../src/modes/http/index.ts";

let root: string;
let server: Awaited<ReturnType<typeof serve>>;

beforeEach(async () => {
	root = await mkdtemp(join(tmpdir(), "rendering-renderer-"));
	const renderer = join(root, "apps/web/dist");
	await mkdir(join(renderer, "assets"), { recursive: true });
	await writeFile(join(renderer, "index.html"), "<!doctype html><div id=root>");
	await writeFile(join(renderer, "assets/app.js"), "console.log(1)");
	await writeFile(
		join(renderer, "assets/big.js"),
		"console.log(1);".repeat(400),
	);
	const config = await loadConfig({ cwd: root, root, values: { experts: [] } });
	server = await serve({ config, port: 0, rendererDir: renderer });
});

afterEach(async () => {
	await server.close();
	await rm(root, { recursive: true, force: true });
});

describe("renderer hosting", () => {
	it("serves the shell, assets and a client route fallback", async () => {
		expect(await (await fetch(`${server.url}/`)).text()).toContain("id=root");
		expect(
			(await fetch(`${server.url}/assets/app.js`)).headers.get("content-type"),
		).toContain("text/javascript");
		expect(
			await (await fetch(`${server.url}/studio/settings`)).text(),
		).toContain("id=root");
	});

	it("compresses text assets and keeps the shell revalidating", async () => {
		const big = "console.log(1);".repeat(400);
		const gzip = await fetch(`${server.url}/assets/big.js`, {
			headers: { "accept-encoding": "gzip" },
		});
		expect(gzip.headers.get("content-encoding")).toBe("gzip");
		expect(gzip.headers.get("vary")?.toLowerCase()).toBe("accept-encoding");
		expect(await gzip.text()).toBe(big);

		const brotli = await fetch(`${server.url}/assets/big.js`, {
			headers: { "accept-encoding": "br" },
		});
		expect(brotli.headers.get("content-encoding")).toBe("br");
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

		// A 14-byte asset gains nothing from an encoding header.
		const small = await fetch(`${server.url}/assets/app.js`, {
			headers: { "accept-encoding": "gzip" },
		});
		expect(small.headers.get("content-encoding")).toBeNull();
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
