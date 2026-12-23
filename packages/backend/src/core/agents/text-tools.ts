import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import type {
	ExtensionAPI,
	ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import type { ScriptNode, WordNode } from "just-bash";
import type { CommandName } from "just-bash/browser";
import { z } from "zod";
import {
	inReferenceRoots,
	partialDirectory,
	readPath,
	type WorkspaceGuardOptions,
	workspaceGuardViolation,
} from "./workspace-guard.ts";

const commands: CommandName[] = [
	"ls",
	"cat",
	"grep",
	"rg",
	"awk",
	"sed",
	"head",
	"tail",
	"cut",
	"sort",
	"uniq",
	"wc",
	"nl",
	"tr",
	"jq",
];
const args = z.strictObject({
	path: z.string().min(1).optional(),
	command: z.string().min(1).max(4096),
});

/** Only projected names exist in the interpreter. No host filesystem, environment or process is mounted. */
async function textEnvironment(
	root: string,
	options: WorkspaceGuardOptions,
	signal?: AbortSignal,
) {
	const { Bash, InMemoryFs } = await import("just-bash/browser");
	const fs = new InMemoryFs({}, { maxTotalBytes: 16 * 1024 * 1024 });
	let count = 0;
	async function visit(directory: string, mount: string, filtered: boolean) {
		signal?.throwIfAborted();
		fs.mkdirSync(mount, { recursive: true });
		const entries = await readdir(directory, { withFileTypes: true });
		for (const entry of entries) {
			if (
				entry.isSymbolicLink() ||
				entry.name === ".git" ||
				entry.name === "node_modules"
			)
				continue;
			const file = join(directory, entry.name);
			const restricted = filtered && !inReferenceRoots(file, options);
			if (
				restricted &&
				!(entry.isDirectory() && partialDirectory(file, options))
			)
				continue;
			if (++count > 5000)
				throw new Error("目录超过 5000 项，请用 path 缩小检索范围");
			const path = join(mount, entry.name);
			if (entry.isDirectory()) await visit(file, path, restricted);
			else if (entry.isFile()) {
				fs.writeFileLazy(path, async () => {
					signal?.throwIfAborted();
					if ((await realpath(file)) !== file) throw new Error("不可读取链接");
					const info = await stat(file);
					if (!info.isFile() || info.size > 4 * 1024 * 1024)
						throw new Error("仅可处理 4 MiB 以内的文本文件");
					return readFile(file, { signal });
				});
			}
		}
	}
	await visit(root, "/data", partialDirectory(root, options));
	const bash = new Bash({
		fs,
		cwd: "/data",
		commands,
		executionLimitProfile: "hardened",
		executionLimits: {
			maxExecutionTimeMs: 5000,
			maxCommandCount: 32,
			// rg charges matching work against this limit even for a single literal search.
			maxLoopIterations: 1_000_000,
			maxAwkIterations: 10000,
			maxOutputSize: 1024 * 1024,
			maxInputBytes: 16 * 1024 * 1024,
		},
	});
	return bash;
}

function result(output: string, limit: number) {
	const lines = output.replace(/\r?\n$/u, "").split("\n");
	const text = lines.slice(0, limit).join("\n");
	const truncated = lines.length > limit || text.length > 24000;
	return {
		content: [
			{
				type: "text" as const,
				text:
					text.slice(0, 24000) +
					(truncated ? "\n[输出已截断，请缩小检索范围]" : ""),
			},
		],
		details: undefined,
	};
}

function plainArgument(word: WordNode) {
	return word.parts.every((part) =>
		part.type === "DoubleQuoted"
			? part.parts.every(
					(item) => item.type === "Literal" || item.type === "Escaped",
				)
			: ["Literal", "Glob", "SingleQuoted", "Escaped"].includes(part.type),
	);
}

function literal(word: WordNode | undefined) {
	const part = word?.parts[0];
	if (word?.parts.length !== 1 || !part) return;
	if (part.type === "Literal" || part.type === "SingleQuoted")
		return part.value;
	if (
		part.type === "DoubleQuoted" &&
		part.parts.length === 1 &&
		part.parts[0]?.type === "Literal"
	)
		return part.parts[0].value;
}

/** Validate every branch before running even the first command. */
function validateTextCommand({ statements }: ScriptNode) {
	const statement = statements[0];
	if (
		statements.length !== 1 ||
		!statement ||
		statement.background ||
		statement.deferredError ||
		statement.operators.includes(";")
	)
		throw new Error("只允许用 |、&& 或 || 组合只读文本命令");
	for (const pipeline of statement.pipelines) {
		if (
			pipeline.negated ||
			pipeline.timed ||
			pipeline.pipeStderr?.some(Boolean)
		)
			throw new Error("只支持普通文本管道");
		for (const cmd of pipeline.commands) {
			const name = cmd.type === "SimpleCommand" && cmd.name?.parts[0];
			if (name && name.type === "Literal" && name.value === "node")
				throw new Error(
					"文本管道不能执行 Node。语法检查请直接调用 diagnose，按标记的行列修复源码。",
				);
			if (
				cmd.type !== "SimpleCommand" ||
				!name ||
				name.type !== "Literal" ||
				cmd.name?.parts.length !== 1 ||
				!commands.some((command) => command === name.value) ||
				cmd.assignments.length ||
				!cmd.args.every(plainArgument)
			)
				throw new Error("仅支持列出的只读命令和普通参数，不能执行子命令");
			if (name.value === "sed") {
				const [flag, range, ...files] = cmd.args.map(literal);
				if (
					flag !== "-n" ||
					!/^\d+(?:,(?:\d+|\$))?p$/u.test(range ?? "") ||
					files.some((file) => !file || file.startsWith("-"))
				)
					throw new Error("sed 仅支持按行读取，例如 sed -n '10,20p' app.js");
			}
			for (const { fd, fdVariable, operator, target } of cmd.redirections) {
				if (
					fd !== 2 ||
					fdVariable ||
					operator !== ">" ||
					target.type !== "Word" ||
					target.parts.length !== 1 ||
					target.parts[0]?.type !== "Literal" ||
					target.parts[0].value !== "/dev/null"
				)
					throw new Error("仅允许 2>/dev/null，不能写入文件");
			}
		}
	}
}

export function textTool(
	cwd: string,
	options: WorkspaceGuardOptions,
): ToolDefinition {
	return {
		name: "text",
		label: "文本管道",
		description: `在 path 指定的授权目录（默认当前任务目录）中用 |、&&、|| 组合只读命令：${commands.join("、")}。命令内使用相对此目录的路径，如 cat *.html | grep 'data-component' | awk '{print $1}'。sed 只支持 -n '10,20p' 按行读取。只允许 2>/dev/null 重定向，不支持变量或子命令。跳过链接和嵌套的 node_modules。`,
		parameters: {
			type: "object",
			properties: {
				path: { type: "string", minLength: 1 },
				command: { type: "string", minLength: 1, maxLength: 4096 },
			},
			required: ["command"],
			additionalProperties: false,
		},
		async execute(_id, raw, signal) {
			const input = args.parse(raw);
			const reason = workspaceGuardViolation("text", input, cwd, options);
			if (reason) throw new Error(reason);
			const root = await realpath(readPath(cwd, input.path ?? ".", options));
			const bash = await textEnvironment(root, options, signal);
			validateTextCommand(bash.transform(input.command).ast);
			// A trailing head must not mask a missing input and skip an explicit || branch.
			const { stdout, stderr, exitCode } = await bash.exec(
				`set -o pipefail\n${input.command}`,
				signal ? { signal } : {},
			);
			signal?.throwIfAborted();
			if (stderr || exitCode > 1)
				throw new Error(stderr.slice(0, 1000) || `文本管道退出码 ${exitCode}`);
			return result(
				exitCode ? `${stdout}（退出码 ${exitCode}）` : stdout || "（无输出）",
				500,
			);
		},
	};
}

/** Keep native pi operations for complete grants. A package ancestor needs a filtered view. */
export async function registerDesignReads(
	pi: ExtensionAPI,
	cwd: string,
	options: WorkspaceGuardOptions,
	tools: readonly string[],
) {
	const sdk = await import("@earendil-works/pi-coding-agent");
	const read = sdk.createReadToolDefinition(cwd);
	const ls = sdk.createLsToolDefinition(cwd);
	const grep = sdk.createGrepToolDefinition(cwd);
	async function target(name: string, path = ".") {
		const reason = workspaceGuardViolation(name, { path }, cwd, options);
		if (reason) throw new Error(reason);
		return realpath(readPath(cwd, path, options));
	}
	const scopedRead: typeof read = {
		...read,
		async execute(id, input, signal, update, ctx) {
			const path = await target("read", input.path);
			return read.execute(id, { ...input, path }, signal, update, ctx);
		},
	};
	const scopedLs: typeof ls = {
		...ls,
		async execute(id, input, signal, update, ctx) {
			const path = await target("ls", input.path);
			if (!partialDirectory(path, options))
				return ls.execute(id, { ...input, path }, signal, update, ctx);
			const entries = await readdir(path, { withFileTypes: true });
			const names = entries
				.filter((entry) => {
					const child = join(path, entry.name);
					return (
						!entry.isSymbolicLink() &&
						(inReferenceRoots(child, options) ||
							partialDirectory(child, options))
					);
				})
				.map((entry) => entry.name + (entry.isDirectory() ? "/" : ""))
				.sort();
			return result(names.join("\n"), input.limit ?? 500);
		},
	};
	const scopedGrep: typeof grep = {
		...grep,
		async execute(id, input, signal, update, ctx) {
			const path = await target("grep", input.path);
			if (!partialDirectory(path, options))
				return grep.execute(id, { ...input, path }, signal, update, ctx);
			const bash = await textEnvironment(path, options, signal);
			const { stdout, stderr, exitCode } = await bash.exec("rg", {
				...(signal ? { signal } : {}),
				args: [
					"-n",
					...(input.ignoreCase ? ["-i"] : []),
					...(input.literal ? ["-F"] : []),
					...(input.glob ? ["-g", input.glob] : []),
					...(input.context ? ["-C", String(input.context)] : []),
					"--",
					input.pattern,
					".",
				],
			});
			signal?.throwIfAborted();
			if (stderr || exitCode > 1)
				throw new Error(stderr.slice(0, 1000) || `搜索退出码 ${exitCode}`);
			return result(stdout || "No matches found", input.limit ?? 100);
		},
	};
	if (tools.includes("read")) pi.registerTool(scopedRead);
	if (tools.includes("ls")) pi.registerTool(scopedLs);
	if (tools.includes("grep")) pi.registerTool(scopedGrep);
}
