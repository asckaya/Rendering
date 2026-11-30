import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
	BaseCheckpointSaver,
	type CheckpointTuple,
	compareWritesSortKeys,
	WRITES_IDX_MAP,
} from "@langchain/langgraph-checkpoint";
import { z } from "zod";
import { redact } from "../../utils/redact.ts";

const rowSchema = z.object({
	thread: z.string(),
	ns: z.string(),
	id: z.string(),
	parent: z.string().nullable(),
	type: z.string(),
	data: z.instanceof(Uint8Array),
});
const writeSchema = z.object({
	task: z.string(),
	path: z.string(),
	idx: z.number(),
	channel: z.string(),
	type: z.string(),
	data: z.instanceof(Uint8Array),
});
type Config = Parameters<BaseCheckpointSaver["getTuple"]>[0];

/** LangGraph saver using Node's SQLite; no Electron native-addon rebuild is required. */
export class GraphCheckpointer extends BaseCheckpointSaver {
	private readonly db: DatabaseSync;

	constructor(path: string) {
		super();
		if (path !== ":memory:")
			mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
		this.db = new DatabaseSync(path);
		this.db.exec(`
			PRAGMA journal_mode=WAL;
			PRAGMA busy_timeout=5000;
			CREATE TABLE IF NOT EXISTS checkpoints (
				thread TEXT, ns TEXT, id TEXT, parent TEXT, type TEXT, data BLOB,
				PRIMARY KEY(thread, ns, id)
			);
			CREATE TABLE IF NOT EXISTS writes (
				thread TEXT, ns TEXT, id TEXT, task TEXT, path TEXT, idx INTEGER,
				channel TEXT, type TEXT, data BLOB,
				PRIMARY KEY(thread, ns, id, task, idx)
			);
		`);
	}

	override async getTuple(
		config: Config,
	): Promise<CheckpointTuple | undefined> {
		const {
			thread_id: thread,
			checkpoint_ns: ns = "",
			checkpoint_id: id,
		} = config.configurable ?? {};
		if (typeof thread !== "string") throw new Error("检查点缺少任务标识");
		const raw =
			typeof id === "string"
				? this.db
						.prepare(
							"SELECT * FROM checkpoints WHERE thread=? AND ns=? AND id=?",
						)
						.get(thread, ns, id)
				: this.db
						.prepare(
							"SELECT * FROM checkpoints WHERE thread=? AND ns=? ORDER BY id DESC LIMIT 1",
						)
						.get(thread, ns);
		if (!raw) return undefined;
		const row = rowSchema.parse(raw);
		const stored = (await this.serde.loadsTyped(row.type, row.data)) as Pick<
			CheckpointTuple,
			"checkpoint" | "metadata"
		>;
		const writes = this.db
			.prepare("SELECT * FROM writes WHERE thread=? AND ns=? AND id=?")
			.all(thread, ns, row.id)
			.map((item) => writeSchema.parse(item));
		writes.sort((a, b) =>
			compareWritesSortKeys([a.path, a.task, a.idx], [b.path, b.task, b.idx]),
		);
		return {
			...stored,
			config: {
				configurable: {
					thread_id: thread,
					checkpoint_ns: ns,
					checkpoint_id: row.id,
				},
			},
			...(row.parent === null
				? {}
				: {
						parentConfig: {
							configurable: {
								thread_id: thread,
								checkpoint_ns: ns,
								checkpoint_id: row.parent,
							},
						},
					}),
			pendingWrites: await Promise.all(
				writes.map(
					async (
						item,
					): Promise<NonNullable<CheckpointTuple["pendingWrites"]>[number]> => [
						item.task,
						item.channel,
						await this.serde.loadsTyped(item.type, item.data),
					],
				),
			),
		};
	}

	override async *list(
		config: Config,
		options: Parameters<BaseCheckpointSaver["list"]>[1] = {},
	) {
		const { thread_id: thread, checkpoint_ns: ns = "" } =
			config.configurable ?? {};
		if (typeof thread !== "string") throw new Error("列举检查点必须指定任务");
		const rows = this.db
			.prepare(
				"SELECT * FROM checkpoints WHERE thread=? AND ns=? ORDER BY id DESC",
			)
			.all(thread, ns);
		let count = 0;
		for (const raw of rows) {
			const row = rowSchema.parse(raw);
			const before: unknown = options.before?.configurable?.checkpoint_id;
			if (typeof before === "string" && row.id >= before) continue;
			if (options.limit !== undefined && count >= options.limit) break;
			const tuple = await this.getTuple({
				configurable: {
					thread_id: thread,
					checkpoint_ns: ns,
					checkpoint_id: row.id,
				},
			});
			if (!tuple) throw new Error("检查点在读取期间被删除");
			if (
				options.filter &&
				!Object.entries(options.filter).every(([key, value]) =>
					Object.entries(tuple.metadata ?? {}).some(
						([name, stored]) =>
							name === key && JSON.stringify(stored) === JSON.stringify(value),
					),
				)
			)
				continue;
			count++;
			yield tuple;
		}
	}

	override async put(
		...[config, checkpoint, metadata]: Parameters<BaseCheckpointSaver["put"]>
	): Promise<Config> {
		const {
			thread_id: thread,
			checkpoint_ns: ns = "",
			checkpoint_id: parent = null,
		} = config.configurable ?? {};
		if (typeof thread !== "string") throw new Error("检查点缺少任务标识");
		const [type, data] = await this.serde.dumpsTyped({ checkpoint, metadata });
		this.db
			.prepare("INSERT OR REPLACE INTO checkpoints VALUES (?, ?, ?, ?, ?, ?)")
			.run(thread, ns, checkpoint.id, parent, type, data);
		return {
			configurable: {
				thread_id: thread,
				checkpoint_ns: ns,
				checkpoint_id: checkpoint.id,
			},
		};
	}

	override async putWrites(
		...[config, writes, task, path = ""]: Parameters<
			BaseCheckpointSaver["putWrites"]
		>
	): Promise<void> {
		const {
			thread_id: thread,
			checkpoint_ns: ns = "",
			checkpoint_id: id,
		} = config.configurable ?? {};
		if (typeof thread !== "string" || typeof id !== "string")
			throw new Error("检查点写入缺少任务或版本标识");
		const values = await Promise.all(
			writes.map(async ([channel, value], index) => {
				const [type, data] = await this.serde.dumpsTyped(
					channel === "__error__" ? redactError(value) : value,
				);
				return { channel, idx: WRITES_IDX_MAP[channel] ?? index, type, data };
			}),
		);
		this.db.exec("BEGIN IMMEDIATE");
		try {
			for (const item of values) {
				const mode = item.idx < 0 ? "REPLACE" : "IGNORE";
				this.db
					.prepare(
						`INSERT OR ${mode} INTO writes VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
					)
					.run(
						thread,
						ns,
						id,
						task,
						path,
						item.idx,
						item.channel,
						item.type,
						item.data,
					);
			}
			this.db.exec("COMMIT");
		} catch (error) {
			this.db.exec("ROLLBACK");
			throw error;
		}
	}

	override async deleteThread(thread: string): Promise<void> {
		this.db.exec("BEGIN IMMEDIATE");
		try {
			this.db.prepare("DELETE FROM writes WHERE thread=?").run(thread);
			this.db.prepare("DELETE FROM checkpoints WHERE thread=?").run(thread);
			this.db.exec("COMMIT");
		} catch (error) {
			this.db.exec("ROLLBACK");
			throw error;
		}
	}

	close(): void {
		this.db.close();
	}
}

/** Error writes may contain provider echoes; redact values before serializing, never JSON syntax. */
function redactError(value: unknown): unknown {
	if (typeof value === "string") return redact(value);
	if (value instanceof Error)
		return { name: value.name, message: redact(value.message) };
	if (Array.isArray(value)) return value.map(redactError);
	if (typeof value === "object" && value !== null)
		return Object.fromEntries(
			Object.entries(value).map(([key, item]) => [key, redactError(item)]),
		);
	return value;
}
