import { describe, expect, it } from "bun:test";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	LEDGER,
	openLedger,
	readTasks,
	updateTask,
} from "../src/core/run/ledger.ts";

async function fresh(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "ledger-"));
	await openLedger(dir, {
		task: "做一个首页",
		plan: "先设计再实现",
		tasks: [
			{ id: "a", role: "a", desc: "A" },
			{ id: "b", role: "b", desc: "B" },
		],
	});
	return dir;
}

describe("collaboration ledger", () => {
	it("initialisation writes the task table and progress", async () => {
		const dir = await fresh();
		const tasks = await readTasks(dir);
		expect(tasks.map((task) => task.id)).toEqual(["a", "b"]);
		expect(tasks.every((task) => !task.passes)).toBe(true);
		await expect(
			readFile(join(dir, LEDGER.progress), "utf8"),
		).resolves.toContain("初始化");
	});

	it("concurrent updates lose no records", async () => {
		const dir = await fresh();
		await Promise.all([
			updateTask(dir, "a", { passes: true, status: "done" }),
			updateTask(dir, "b", { status: "running", result: "进行中" }),
		]);

		const tasks = await readTasks(dir);
		expect(tasks.find((task) => task.id === "a")?.passes).toBe(true);
		expect(tasks.find((task) => task.id === "b")?.result).toBe("进行中");
	});

	it("a corrupt tasks.json throws instead of wiping the ledger", async () => {
		const dir = await fresh();
		const path = join(dir, LEDGER.tasks);
		await writeFile(path, "{ 坏掉的 json", "utf8");

		await expect(updateTask(dir, "a", { status: "done" })).rejects.toThrow(
			/损坏/,
		);
		// The original text must survive, never be overwritten with []
		await expect(readFile(path, "utf8")).resolves.toContain("坏掉的");
	});
});
