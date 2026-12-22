import { afterEach, describe, expect, it } from "bun:test";
import { createUserStore } from "../src/core/auth/users.ts";
import { openDatabase } from "../src/core/run/database.ts";
import { SqliteRunStore } from "../src/core/run/sqlite-run-store.ts";

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
	for (const cleanup of cleanups.splice(0)) await cleanup();
});

function store() {
	const database = openDatabase(":memory:");
	const runs = new SqliteRunStore(database);
	cleanups.push(() => runs.close());
	return { database, runs };
}

function seed(runs: SqliteRunStore, id: string, project = "demo") {
	runs.create({
		id,
		project,
		workflow: "page",
		input: "设计页面",
		startedAt: 1_000,
	});
	runs.markRunning(id);
}

describe("run ownership", () => {
	it("grants a lease to one worker and refuses a second while it is live", () => {
		const { runs } = store();
		seed(runs, "run-1");
		expect(runs.claim("run-1", "worker-a", 30_000, 1_000)).toBe(true);
		expect(runs.claim("run-1", "worker-b", 30_000, 1_000)).toBe(false);
		// The owner renews and keeps it.
		expect(runs.claim("run-1", "worker-a", 30_000, 20_000)).toBe(true);
		// Another worker takes over only after the lease expires.
		expect(runs.claim("run-1", "worker-b", 30_000, 50_001)).toBe(true);
		expect(runs.owner("run-1")).toBe("worker-b");
	});

	it("keeps one live run per project, because ledger and dist have one writer", () => {
		const { runs } = store();
		seed(runs, "run-1");
		seed(runs, "run-2");
		expect(runs.claim("run-1", "worker-a", 30_000, 1_000)).toBe(true);
		expect(runs.claim("run-2", "worker-b", 30_000, 1_000)).toBe(false);
		runs.release("run-1", "worker-a");
		expect(runs.claim("run-2", "worker-b", 30_000, 2_000)).toBe(true);
	});

	it("reports cancellation through the heartbeat and stops renewing after release", () => {
		const { runs } = store();
		seed(runs, "run-1");
		expect(runs.claim("run-1", "worker-a", 30_000, 1_000)).toBe(true);
		expect(runs.heartbeat("run-1", "worker-a", 30_000, 2_000)).toEqual({
			alive: true,
			cancelRequested: false,
		});
		runs.requestCancel("run-1");
		expect(runs.heartbeat("run-1", "worker-a", 30_000, 3_000)).toEqual({
			alive: true,
			cancelRequested: true,
		});
		// A worker that no longer owns the lease does not get to extend it.
		expect(runs.heartbeat("run-1", "worker-b", 30_000, 4_000)).toEqual({
			alive: false,
			cancelRequested: false,
		});
		runs.release("run-1", "worker-a");
		expect(runs.owner("run-1")).toBeNull();
	});

	it("fails runs whose owner stopped heartbeating, except the caller's own", () => {
		const { runs } = store();
		seed(runs, "dead");
		seed(runs, "mine", "other");
		expect(runs.claim("dead", "worker-a", 30_000, 1_000)).toBe(true);
		expect(runs.claim("mine", "worker-b", 30_000, 1_000)).toBe(true);
		expect(
			runs.reapExpired(31_001, "worker-b", "执行进程已退出", 60_000),
		).toEqual(["dead"]);
		expect(runs.get("dead")?.status).toBe("failed");
		expect(runs.get("mine")?.status).toBe("running");
	});
});

describe("event replay", () => {
	it("returns stored events after a cursor in order", () => {
		const { runs } = store();
		seed(runs, "run-1");
		runs.appendEvent("run-1", {
			type: "run:start",
			workflow: "page",
			input: "设计页面",
		});
		runs.appendEvent("run-1", {
			type: "step:start",
			step: "ux",
			title: "体验",
		});
		runs.appendEvent("run-1", { type: "step:done", step: "ux", ms: 1 });
		const first = runs.eventsSince("run-1", -1, 2);
		expect(first.map((entry) => entry.seq)).toEqual([0, 1]);
		const rest = runs.eventsSince("run-1", first.at(-1)?.seq ?? 0);
		expect(rest).toHaveLength(1);
		expect(rest[0]?.event.type).toBe("step:done");
	});
});

describe("thread memory", () => {
	it("loads the first-run memory for a whole page in one map", () => {
		const { runs } = store();
		seed(runs, "run-1");
		seed(runs, "run-2", "other");
		runs.appendEvent("run-1", {
			type: "run:memory",
			task: {},
			turns: [{ id: "run-1", input: "设计页面", answers: [] }],
		});
		const memories = runs.memories(["run-1", "run-2"]);
		expect(memories.get("run-1")?.type).toBe("run:memory");
		expect(memories.has("run-2")).toBe(false);
	});
});

describe("users", () => {
	it("stores only a token hash, resolves the token and honours disable", () => {
		const { database } = store();
		const users = createUserStore(database);
		const { user, token } = users.create("alice");
		expect(users.byToken(token)?.id).toBe(user.id);
		expect(users.byToken("rk_wrong")).toBeUndefined();
		const row = database
			.prepare("SELECT token_hash FROM users WHERE id = ?")
			.get(user.id) as { token_hash: string };
		expect(row.token_hash).not.toContain(token);
		expect(users.disable(user.id)).toBe(true);
		expect(users.byToken(token)).toBeUndefined();
	});

	it("attaches an existing local token to the default user once", () => {
		const { database } = store();
		const users = createUserStore(database);
		const token = "local-workspace-token-value";
		const first = users.ensure("default", token);
		const second = users.ensure("default", token);
		expect(second.id).toBe(first.id);
		expect(users.count()).toBe(1);
		expect(users.byToken(token)?.id).toBe(first.id);
	});
});
