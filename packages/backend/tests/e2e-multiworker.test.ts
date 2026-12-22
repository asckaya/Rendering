import { afterEach, describe, expect, it, vi } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RenderingConfig } from "../src/core/config/spec.ts";
import type {
	ExpertAnswerer,
	QuestionForm,
} from "../src/core/run/questions.ts";
import { workerCount } from "../src/modes/http/cluster.ts";
import { serve } from "../src/modes/http/index.ts";

/**
 * End-to-end over HTTP with two servers sharing one database, the shape `--workers 2` runs. The
 * pending question lives in the owning worker's memory, so an answer posted to the other worker
 * only works because it is persisted as an event.
 */
const control = vi.hoisted(() => ({
	form: undefined as QuestionForm | undefined,
}));

vi.mock("../src/workflows/page/index.ts", async () => {
	const { defineWorkflow } = await import("../src/core/run/workflow.ts");
	const { step } = await import("../src/core/run/workflow-step.ts");
	const { initialPageState } = await import("../src/workflows/page/state.ts");
	return {
		pageWorkflow: (options: { answerer: ExpertAnswerer }) =>
			defineWorkflow({
				id: "page",
				title: "跨进程确认",
				init: () => initialPageState(),
				steps: [
					step("ask", "确认方向", async ({ signal }) => {
						control.form = {
							id: "e2e-form",
							title: "确认方向",
							questions: [
								{
									id: "style",
									label: "风格",
									type: "radio",
									required: true,
									options: ["简洁", "丰富"],
								},
							],
						};
						await options.answerer(control.form, {
							step: "ask",
							ordinal: 1,
							signal,
						});
						// Real steps re-check the signal after a pause; a cancelled run must not finish as done.
						signal.throwIfAborted();
					}),
				],
			}),
	};
});

type Server = Awaited<ReturnType<typeof serve>>;
type Frame = { id?: number; event: { type: string } & Record<string, unknown> };

const roots: string[] = [];
const servers: Server[] = [];
const originalWorkerId = process.env.RENDERING_WORKER_ID;
const originalAdminToken = process.env.RENDERING_ADMIN_TOKEN;
const originalWorkers = process.env.RENDERING_WORKERS;

afterEach(async () => {
	for (const server of servers.splice(0).reverse()) await server.close();
	for (const root of roots.splice(0))
		await rm(root, { recursive: true, force: true });
	restore("RENDERING_WORKER_ID", originalWorkerId);
	restore("RENDERING_ADMIN_TOKEN", originalAdminToken);
	restore("RENDERING_WORKERS", originalWorkers);
});

it("shares a fixed listener only with explicit worker configuration", () => {
	delete process.env.RENDERING_WORKERS;
	expect(workerCount()).toBe(1);
	process.env.RENDERING_WORKERS = "3";
	expect(workerCount()).toBe(3);
	expect(workerCount("2")).toBe(2);
	for (const value of ["0", "-1", "2.5", "invalid"])
		expect(() => workerCount(value)).toThrow("正整数");
});

function restore(name: string, value: string | undefined): void {
	if (value === undefined) delete process.env[name];
	else process.env[name] = value;
}

async function configuration(): Promise<RenderingConfig> {
	const root = await mkdtemp(join(tmpdir(), "rendering-e2e-"));
	roots.push(root);
	await mkdir(join(root, "workflows"));
	await mkdir(join(root, "config/design-systems/eastern"), { recursive: true });
	await writeFile(
		join(root, "workflows/page.yaml"),
		"id: page\ntitle: 跨进程确认\nsteps:\n  - { id: ask, title: 确认, kind: internal }\n",
	);
	return {
		rootDir: root,
		agentDir: join(root, "agent"),
		databasePath: join(root, "runs.sqlite"),
		workspaceRoot: join(root, "projects"),
		outDir: join(root, "out"),
		workflowDir: join(root, "workflows"),
		workflow: "page",
		skillRoots: [],
		skillPolicy: {
			namespace: "ceair",
			publisher: "rendering-ceair",
			ontologyFile: "ceair.yaml",
		},
		models: [],
		experts: [],
		rules: [],
		keepWorkspace: true,
		maxRepairRounds: 0,
		theme: "brand-blue",
		fontScale: "md",
		themeMode: "light",
		designSystem: "eastern",
		target: "static-html",
		browserConcurrency: 1,
		maxConcurrentRuns: 0,
		timeoutMs: 60_000,
		runtime: {
			id: "must-not-call-model",
			run() {
				throw new Error("测试不应调用模型");
			},
		},
	};
}

/** The real cluster passes the slot id through the environment before every fork. */
async function boot(config: RenderingConfig, id: string): Promise<Server> {
	process.env.RENDERING_WORKER_ID = id;
	const server = await serve({ config, port: 0 });
	servers.push(server);
	return server;
}

function frames(response: Response): AsyncGenerator<Frame> {
	if (!response.body) throw new Error("未返回 SSE 事件流");
	const reader = response.body.getReader();
	const decoder = new TextDecoder();
	let pending = "";
	return (async function* () {
		while (true) {
			const chunk = await reader.read();
			if (chunk.done) return;
			pending += decoder.decode(chunk.value, { stream: true });
			const blocks = pending.split("\n\n");
			pending = blocks.pop() ?? "";
			for (const block of blocks) {
				let id: number | undefined;
				const data: string[] = [];
				for (const line of block.split("\n")) {
					if (line.startsWith("id: ")) id = Number(line.slice(4));
					if (line.startsWith("data: ")) data.push(line.slice(6));
				}
				if (data.length === 0) continue;
				yield {
					...(id === undefined ? {} : { id }),
					event: JSON.parse(data.join("\n")),
				};
			}
		}
	})();
}

async function startRun(server: Server, token: string, input: string) {
	const response = await fetch(`${server.url}/runs`, {
		method: "POST",
		headers: {
			Authorization: `Bearer ${token}`,
			"Content-Type": "application/json",
		},
		body: JSON.stringify({
			input,
			project: "e2e",
			options: { target: "static-html" },
		}),
	});
	expect(response.status).toBe(200);
	const stream = frames(response);
	let head: IteratorResult<Frame>;
	do {
		head = await stream.next();
		if (head.done) throw new Error("事件流在 run:id 之前结束");
	} while (head.value.event.type !== "run:id");
	const rest = (async function* () {
		yield head.value;
		yield* stream;
	})();
	return { stream: rest, runId: String(head.value.event.id) };
}

async function until(
	stream: AsyncGenerator<Frame>,
	type: string,
): Promise<Frame & { id: number }> {
	const seen: string[] = [];
	for await (const frame of stream) {
		seen.push(
			`${frame.event.type}${frame.event.type === "run:failed" ? `:${String(frame.event.error)}` : ""}`,
		);
		if (frame.event.type === type && frame.id !== undefined)
			return frame as Frame & { id: number };
	}
	throw new Error(`事件流在 ${type} 之前结束: ${seen.join(", ")}`);
}

async function status(
	server: Server,
	token: string,
	runId: string,
): Promise<string> {
	const response = await fetch(`${server.url}/runs/${runId}`, {
		headers: { Authorization: `Bearer ${token}` },
	});
	expect(response.status).toBe(200);
	const body = (await response.json()) as { record: { status: string } };
	return body.record.status;
}

describe("two workers over HTTP", () => {
	it("answers a run on the other worker, replays it, and keeps users apart", async () => {
		const config = await configuration();
		process.env.RENDERING_ADMIN_TOKEN = "e2e-admin";
		const first = await boot(config, "0");
		const second = await boot(config, "1");

		const created = await fetch(`${first.url}/users`, {
			method: "POST",
			headers: {
				Authorization: "Bearer e2e-admin",
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ name: "bob" }),
		});
		expect(created.status).toBe(201);
		const bob = (await created.json()) as {
			user: { id: string; name: string };
			token: string;
		};
		expect(bob.user.name).toBe("bob");
		expect(bob.token.startsWith("rk_")).toBe(true);

		const { stream, runId } = await startRun(first, bob.token, "预算工作台");
		const asked = await until(stream, "question:asked");
		expect(asked.event.formId).toBeTypeOf("string");

		const answered = await fetch(`${second.url}/runs/${runId}/answers`, {
			method: "POST",
			headers: {
				Authorization: `Bearer ${bob.token}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				formId: asked.event.formId,
				answers: { style: "简洁" },
			}),
		});
		expect(answered.status).toBe(202);
		expect(await answered.json()).toEqual({ ok: true });
		// The owning worker sees the persisted answer and finishes without the HTTP caller
		// touching its memory: poll the database through the second server.
		await expect
			.poll(() => status(second, bob.token, runId), { timeout: 5_000 })
			.toBe("done");

		const replay = await fetch(`${second.url}/runs/${runId}/events?since=-1`, {
			headers: { Authorization: `Bearer ${bob.token}` },
		});
		expect(replay.status).toBe(200);
		const types: string[] = [];
		for await (const frame of await frames(replay))
			types.push(frame.event.type);
		expect(types).toContain("question:asked");
		expect(types.filter((type) => type === "question:answered")).toHaveLength(
			1,
		);

		expect(
			(
				(await (
					await fetch(`${first.url}/runs/${runId}`, {
						headers: { Authorization: `Bearer ${bob.token}` },
					})
				).json()) as { record: { userId: string } }
			).record.userId,
		).toBe(bob.user.id);
		// The workspace owner cannot read another user's run or projects.
		expect(
			(
				await fetch(`${second.url}/runs/${runId}`, {
					headers: { Authorization: `Bearer ${second.token}` },
				})
			).status,
		).toBe(404);
		const aliceHistory = (await (
			await fetch(`${second.url}/runs`, {
				headers: { Authorization: `Bearer ${second.token}` },
			})
		).json()) as { runs: { id: string }[] };
		expect(aliceHistory.runs.map((run) => run.id)).not.toContain(runId);
	});

	it("cancels a run from the worker that does not own it", async () => {
		const config = await configuration();
		process.env.RENDERING_ADMIN_TOKEN = "e2e-admin";
		const first = await boot(config, "0");
		const second = await boot(config, "1");

		const created = await fetch(`${first.url}/users`, {
			method: "POST",
			headers: {
				Authorization: "Bearer e2e-admin",
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ name: "carol" }),
		});
		const carol = (await created.json()) as { token: string };

		const { stream, runId } = await startRun(first, carol.token, "取消我");
		await until(stream, "question:asked");

		const cancelled = await fetch(`${second.url}/runs/${runId}/cancel`, {
			method: "POST",
			headers: { Authorization: `Bearer ${carol.token}` },
		});
		expect(cancelled.status).toBe(202);
		await expect
			.poll(() => status(second, carol.token, runId), { timeout: 5_000 })
			.toBe("cancelled");
		const replay = await fetch(`${second.url}/runs/${runId}/events?since=-1`, {
			headers: { Authorization: `Bearer ${carol.token}` },
		});
		const types: string[] = [];
		for await (const frame of await frames(replay))
			types.push(frame.event.type);
		expect(types).toContain("run:cancelled");
	});
});
