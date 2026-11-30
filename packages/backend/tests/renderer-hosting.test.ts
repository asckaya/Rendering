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
	const renderer = join(root, "apps/desktop/dist");
	await mkdir(join(renderer, "assets"), { recursive: true });
	await writeFile(join(renderer, "index.html"), "<!doctype html><div id=root>");
	await writeFile(join(renderer, "assets/app.js"), "console.log(1)");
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
		).toBe("text/javascript; charset=utf-8");
		expect(
			await (await fetch(`${server.url}/studio/settings`)).text(),
		).toContain("id=root");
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
