import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	ConfigError,
	ExternalServiceError,
	isCancelled,
	RunCancelled,
	WorkspaceError,
} from "../src/core/run/errors.ts";
import {
	isProjectBusy,
	withProjectLock,
} from "../src/core/run/project-lock.ts";
import {
	authorized,
	issueToken,
	presentedToken,
	readToken,
} from "../src/modes/http/auth.ts";

describe("service token", () => {
	it("generated once, persisted and reused", async () => {
		const dir = await mkdtemp(join(tmpdir(), "token-"));
		const first = issueToken(dir);
		expect(first.length).toBeGreaterThanOrEqual(24);
		expect(issueToken(dir)).toBe(first);
		expect(readToken(dir)).toBe(first);
	});

	it("only the matching token is accepted", async () => {
		const dir = await mkdtemp(join(tmpdir(), "token-"));
		const token = issueToken(dir);

		const withHeader = (headers: Record<string, string>) =>
			({ headers }) as never;
		expect(
			authorized(withHeader({ authorization: `Bearer ${token}` }), token),
		).toBe(true);
		expect(authorized(withHeader({ "x-rendering-token": token }), token)).toBe(
			true,
		);
		expect(
			authorized(
				withHeader({ authorization: "Bearer wrong-token-value" }),
				token,
			),
		).toBe(false);
		expect(authorized(withHeader({}), token)).toBe(false);
		expect(
			presentedToken(withHeader({ authorization: `Bearer ${token}` })),
		).toBe(token);
	});
});

describe("project lock", () => {
	it("same project serialises, different projects run in parallel", async () => {
		const order: string[] = [];

		const slow = withProjectLock("/p/a", async () => {
			order.push("a1-start");
			await new Promise((resolve) => setTimeout(resolve, 30));
			order.push("a1-end");
		});
		const queued = withProjectLock("/p/a", async () => {
			order.push("a2");
		});
		const other = withProjectLock("/p/b", async () => {
			order.push("b");
		});

		await Promise.all([slow, queued, other]);

		// a2 must run after a1, while b is unaffected
		expect(order.indexOf("a2")).toBeGreaterThan(order.indexOf("a1-end"));
		expect(order).toContain("b");
	});

	it("a throwing task still releases the lock", async () => {
		await expect(
			withProjectLock("/p/c", async () => {
				throw new Error("boom");
			}),
		).rejects.toThrow("boom");

		await expect(withProjectLock("/p/c", async () => "ok")).resolves.toBe("ok");
	});

	it("busy state can be queried", async () => {
		const running = withProjectLock(
			"/p/d",
			() => new Promise((resolve) => setTimeout(resolve, 20)),
		);
		expect(isProjectBusy("/p/d")).toBe(true);
		await running;
	});

	it("a finished run stops reporting the project as busy", async () => {
		await expect(withProjectLock("/p/e", async () => "done")).resolves.toBe(
			"done",
		);
		expect(isProjectBusy("/p/e")).toBe(false);
	});

	it("a failed run stops reporting the project as busy", async () => {
		await expect(
			withProjectLock("/p/f", async () => {
				throw new Error("boom");
			}),
		).rejects.toThrow("boom");
		expect(isProjectBusy("/p/f")).toBe(false);
	});
});

describe("error classification", () => {
	it("cancellation and failure stay distinct", () => {
		expect(isCancelled(new RunCancelled("implement"))).toBe(true);
		expect(isCancelled(new DOMException("aborted", "AbortError"))).toBe(true);
		expect(isCancelled(new Error("命令失败（1）"))).toBe(false);
	});

	it("external service errors name the provider and keep the status", () => {
		const error = new ExternalServiceError("Figma", "x", { status: 401 });
		expect(error.message).toContain("Figma");
		expect(error.status).toBe(401);
		expect(error.code).toBe("EXTERNAL_SERVICE");
	});

	it("configuration and workspace errors carry locating information", () => {
		expect(new ConfigError("theme", "未知主题").message).toContain("theme");
		expect(new WorkspaceError("/tmp/x", "权限不足").message).toContain(
			"/tmp/x",
		);
	});
});

describe("timeouts are not cancellations", () => {
	it("TimeoutError counts as a timeout, not a cancellation", async () => {
		const { isTimeout, RunTimedOut } = await import(
			"../src/core/run/errors.ts"
		);
		expect(isTimeout(new DOMException("timeout", "TimeoutError"))).toBe(true);
		expect(isTimeout(new DOMException("abort", "AbortError"))).toBe(false);
		expect(isTimeout(new RunTimedOut("deliver", 3_600_000))).toBe(true);
	});

	it("timeout messages carry the budget and the failing step", async () => {
		const { RunTimedOut } = await import("../src/core/run/errors.ts");
		const error = new RunTimedOut("deliver", 900_000);
		expect(error.code).toBe("TIMEOUT");
		expect(error.message).toContain("15 分钟");
		expect(error.message).toContain("deliver");
	});

	it("a timeout is never treated as a cancellation", async () => {
		const { isCancelled, RunTimedOut } = await import(
			"../src/core/run/errors.ts"
		);
		expect(isCancelled(new RunTimedOut("deliver", 1000))).toBe(false);
	});
});
