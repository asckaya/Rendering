import { describe, expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createUserStore } from "../src/core/auth/users.ts";
import { openDatabase } from "../src/core/run/database.ts";
import { createAuth } from "../src/modes/http/auth.ts";
import { allowedOrigin, requestOrigin } from "../src/modes/http/respond.ts";

function request(headers: Record<string, string>): Request {
	return new Request("http://127.0.0.1/", { headers });
}

async function setup(sso?: Parameters<typeof createAuth>[0]["sso"]) {
	const root = await mkdtemp(join(tmpdir(), "rendering-auth-test-"));
	const db = openDatabase(":memory:");
	const users = createUserStore(db);
	const auth = createAuth({
		users,
		workspaceRoot: root,
		...(sso ? { sso } : {}),
	});
	return {
		root,
		auth,
		users,
		async close() {
			db.close();
			await rm(root, { recursive: true, force: true });
		},
	};
}

describe("intranet SSO header authentication", () => {
	it("maps a trusted proxy identity to one local user and disables local bootstrap/admin trust", async () => {
		const fixture = await setup({ header: "x-auth-request-user" });
		try {
			const headers = { "x-auth-request-user": "zhang.san@ceair.com" };
			const first = fixture.auth.authenticate(request(headers), "127.0.0.1");
			const second = fixture.auth.authenticate(request(headers), "127.0.0.1");
			expect(first?.name).toBe("zhang.san@ceair.com");
			expect(second?.id).toBe(first?.id);
			expect(fixture.auth.bootstrapToken("127.0.0.1")).toBeUndefined();
			expect(fixture.auth.isAdmin(request({}), "127.0.0.1")).toBe(false);
		} finally {
			await fixture.close();
		}
	});

	it("rejects a spoofed identity header from an untrusted network address", async () => {
		const fixture = await setup({ header: "x-auth-request-user" });
		try {
			expect(
				fixture.auth.authenticate(
					request({ "x-auth-request-user": "attacker" }),
					"10.20.30.40",
				),
			).toBeUndefined();
			expect(
				fixture.auth.authenticate(
					request({ "x-auth-request-user": "../escape" }),
					"127.0.0.1",
				),
			).toBeUndefined();
		} finally {
			await fixture.close();
		}
	});

	it("requires the shared proxy secret when configured, even from loopback", async () => {
		const fixture = await setup({
			header: "x-auth-request-user",
			secretHeader: "x-rendering-sso-secret",
			secret: "shared-proxy-secret",
			adminHeader: "x-auth-request-groups",
			adminValue: "ux-admins",
		});
		try {
			expect(
				fixture.auth.authenticate(
					request({ "x-auth-request-user": "li.si" }),
					"127.0.0.1",
				),
			).toBeUndefined();
			expect(
				fixture.auth.authenticate(
					request({
						"x-auth-request-user": "li.si",
						"x-rendering-sso-secret": "wrong",
					}),
					"127.0.0.1",
				),
			).toBeUndefined();
			const headers = {
				"x-auth-request-user": "li.si",
				"x-rendering-sso-secret": "shared-proxy-secret",
			};
			expect(
				fixture.auth.authenticate(request(headers), "10.0.0.8")?.name,
			).toBe("li.si");
			expect(fixture.auth.isAdmin(request(headers), "10.0.0.8")).toBe(false);
			expect(
				fixture.auth.isAdmin(
					request({ ...headers, "x-auth-request-groups": "ux-admins" }),
					"10.0.0.8",
				),
			).toBe(true);
		} finally {
			await fixture.close();
		}
	});

	it("keeps bearer-token user authentication alongside SSO and prefers the SSO identity when present", async () => {
		const fixture = await setup({ header: "x-auth-request-user" });
		try {
			const created = fixture.users.create("local-admin");
			expect(
				fixture.auth.authenticate(
					request({ authorization: `Bearer ${created.token}` }),
					"127.0.0.1",
				)?.id,
			).toBe(created.user.id);
			expect(
				fixture.auth.authenticate(
					request({
						authorization: `Bearer ${created.token}`,
						"x-auth-request-user": "li.si@ceair.com",
					}),
					"127.0.0.1",
				)?.name,
			).toBe("li.si@ceair.com");
		} finally {
			await fixture.close();
		}
	});
});

describe("reverse proxy origin handling", () => {
	it("uses forwarded scheme and host for same-origin CORS and preview origin", () => {
		const proxied = request({
			"x-forwarded-proto": "https",
			"x-forwarded-host": "ux-employee.ceair.example",
			origin: "https://ux-employee.ceair.example",
		});
		expect(requestOrigin(proxied)).toBe("https://ux-employee.ceair.example");
		expect(allowedOrigin(proxied)).toBe("https://ux-employee.ceair.example");
		expect(
			allowedOrigin(
				request({
					"x-forwarded-proto": "https",
					"x-forwarded-host": "ux-employee.ceair.example",
					origin: "https://evil.example",
				}),
			),
		).toBe("http://127.0.0.1");
	});
});
