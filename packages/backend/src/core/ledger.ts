import {
	appendFile,
	mkdir,
	readFile,
	rename,
	writeFile,
} from "node:fs/promises";
import { join } from "node:path";

/**
 * Ledger: the single shared state for multi-agent collaboration.
 *
 * Follows the 2026 mainstream (Anthropic orchestrator-worker, Codex ledger pattern):
 * - state lives on disk; agents do not message each other, each call re-reads it
 * - `task.md` is written once and read-only, `plan.md` is written by the orchestrator only, `tasks.json` is partitioned by role
 * - `notes.md` is append-only and signed, so "who decided this" stays traceable
 *
 * Upside: bounded context, crash-resumable runs and auditable artifacts.
 */
const LEDGER_DIR = "ledger";

export const LEDGER = {
	task: "ledger/task.md",
	plan: "ledger/plan.md",
	tasks: "ledger/tasks.json",
	notes: "ledger/notes.md",
	findings: "ledger/findings.json",
	/** Human-readable progress trail; a new session re-aligns through it quickly. */
	progress: "ledger/progress.txt",
} as const;

export type TaskStatus = "pending" | "running" | "done" | "failed";

export interface LedgerTask {
	readonly id: string;
	readonly role: string;
	readonly desc: string;
	/**
	 * Whether the request has been satisfied.
	 *
	 * A JSON boolean instead of a ticked Markdown list: models rarely edit another field,
	 * but love rewriting whole paragraphs. Taken from Anthropic's long-task harness practice.
	 */
	passes: boolean;
	status: TaskStatus;
	/** Artifact reference (relative path), not the body text. */
	artifacts: string[];
	/** One-line result for the orchestrator; never paste the full text. */
	result: string;
}

export interface Ledger {
	readonly dir: string;
}

/** Initialise: write the original request and plan, preset tasks as pending per role. */
export async function openLedger(
	workspace: string,
	input: {
		task: string;
		plan: string;
		tasks: readonly Omit<
			LedgerTask,
			"status" | "artifacts" | "result" | "passes"
		>[];
	},
): Promise<Ledger> {
	const dir = join(workspace, LEDGER_DIR);
	await mkdir(dir, { recursive: true });

	await writeFile(
		join(workspace, LEDGER.task),
		`${input.task.trim()}\n`,
		"utf8",
	);
	await writeFile(
		join(workspace, LEDGER.plan),
		`${input.plan.trim()}\n`,
		"utf8",
	);
	await writeFile(
		join(workspace, LEDGER.notes),
		`# 协作记录\n\n- [${stamp()}] orchestrator 建立 ledger\n`,
		"utf8",
	);
	await writeTasks(
		workspace,
		input.tasks.map((task) => ({
			...task,
			passes: false,
			status: "pending" as const,
			artifacts: [] as string[],
			result: "",
		})),
	);
	await writeFile(
		join(workspace, LEDGER.progress),
		`# 进度\n\n- [${stamp()}] 初始化，共 ${input.tasks.length} 项\n`,
		"utf8",
	);

	return { dir };
}

export async function readTasks(
	workspace: string,
): Promise<readonly LedgerTask[]> {
	const path = join(workspace, LEDGER.tasks);
	let raw: string;

	try {
		raw = await readFile(path, "utf8");
	} catch (error) {
		// Only a missing file may be treated as empty; permission or I/O errors must throw,
		// otherwise updateTask writes the empty table back and wipes the ledger.
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
		throw error;
	}

	try {
		return JSON.parse(raw) as LedgerTask[];
	} catch {
		throw new Error(`tasks.json 已损坏，无法解析：${path}`);
	}
}

/** One lock per workspace: tasks.json is read-modify-write, so concurrency overwrites. */
const locks = new Map<string, Promise<unknown>>();

async function withLock<T>(
	workspace: string,
	task: () => Promise<T>,
): Promise<T> {
	const previous = locks.get(workspace) ?? Promise.resolve();
	const next = previous.then(task, task);
	locks.set(
		workspace,
		next.catch(() => undefined),
	);
	return next;
}

/** Mark a task state; only the orchestrator and the owning role write it, race-free. */
export async function updateTask(
	workspace: string,
	id: string,
	patch: Partial<Pick<LedgerTask, "status" | "result" | "passes">> & {
		artifacts?: readonly string[];
	},
): Promise<void> {
	await withLock(workspace, async () => {
		const tasks = await readTasks(workspace);
		const next = tasks.map((task) =>
			task.id === id
				? {
						...task,
						...(patch.passes === undefined ? {} : { passes: patch.passes }),
						...(patch.status === undefined ? {} : { status: patch.status }),
						...(patch.result === undefined ? {} : { result: patch.result }),
						...(patch.artifacts === undefined
							? {}
							: { artifacts: [...patch.artifacts] }),
					}
				: task,
		);
		await writeTasks(workspace, next);
	});
}

/** Append a signed record. Never rewrite history. */
export async function appendNote(
	workspace: string,
	role: string,
	text: string,
): Promise<void> {
	// The directory may not exist yet when this runs before openLedger.
	await mkdir(join(workspace, LEDGER_DIR), { recursive: true });
	const line = `- [${stamp()}] ${role}: ${text.trim().replace(/\s+/gu, " ").slice(0, 400)}\n`;
	await appendFile(join(workspace, LEDGER.notes), line, "utf8");
}

/** Append a human-readable progress line; restoring a session reads it first. */
export async function appendProgress(
	workspace: string,
	text: string,
): Promise<void> {
	await mkdir(join(workspace, LEDGER_DIR), { recursive: true });
	await appendFile(
		join(workspace, LEDGER.progress),
		`- [${stamp()}] ${text.trim().slice(0, 300)}\n`,
		"utf8",
	);
}

/**
 * No-progress guard: when the same set of findings survives two rounds, stop retrying.
 *
 * Both Anthropic and the Codex ledger stress this: without it,
 * repair loops burn budget and make the result worse.
 */
export function isStuck(
	previous: readonly string[],
	current: readonly string[],
): boolean {
	if (previous.length === 0 || current.length === 0) return false;
	const key = (items: readonly string[]) => [...items].sort().join("|");
	return key(previous) === key(current);
}

/** Agent output returns by reference: path plus one line, never the body. */
export interface ArtifactRef {
	readonly path: string;
	readonly summary: string;
}

async function writeTasks(
	workspace: string,
	tasks: readonly LedgerTask[],
): Promise<void> {
	// Write a temporary file then rename, so a killed process never leaves half-written JSON.
	const path = join(workspace, LEDGER.tasks);
	const tmp = `${path}.tmp`;
	await writeFile(tmp, `${JSON.stringify(tasks, null, 2)}\n`, "utf8");
	await rename(tmp, path);
}

function stamp(): string {
	return new Date().toISOString().slice(11, 19);
}
