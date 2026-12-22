import { spawn } from "node:child_process";
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import {
	type FilesystemConfig,
	SandboxManager,
	type SandboxRuntimeConfig,
} from "@anthropic-ai/sandbox-runtime";
import {
	type BashOperations,
	createBashTool,
} from "@earendil-works/pi-coding-agent";
import type { WorkspaceGuardOptions } from "./workspace-guard.ts";

let ready: Promise<void> | undefined;
let wrapQueue: Promise<unknown> = Promise.resolve();

function allowedDomains(): string[] {
	return (process.env.RENDERING_SANDBOX_ALLOWED_DOMAINS ?? "")
		.split(",")
		.map((domain) => domain.trim())
		.filter((domain) => domain.length > 0);
}

function pathDirs(): string[] {
	return (process.env.PATH ?? "")
		.split(delimiter)
		.filter((dir) => dir.length > 0)
		.map(canonical)
		.filter((dir) => existsSync(dir));
}

function deniedReadPaths(): string[] {
	const home = canonical(homedir());
	return process.platform === "darwin"
		? [home, "/tmp", "/private/tmp", "/Applications", "/Volumes"]
		: [home, "/home", "/root", "/tmp"];
}

function posixShell(): string {
	const bash = Bun.which("bash");
	if (bash !== null && bash.length > 0) return bash;
	return existsSync("/bin/bash") ? "/bin/bash" : "/bin/sh";
}

function ensureSandbox(): Promise<void> {
	if (!SandboxManager.isSupportedPlatform())
		return Promise.reject(
			new Error("当前平台不支持操作系统级命令沙箱，已拒绝执行命令"),
		);
	ready ??= (async () => {
		const config: SandboxRuntimeConfig = {
			network: {
				allowedDomains: allowedDomains(),
				deniedDomains: [],
				allowLocalBinding: true,
			},
			filesystem: {
				denyRead: [],
				allowRead: [],
				allowWrite: [],
				denyWrite: [],
			},
		};
		await SandboxManager.initialize(config);
		const dependencies = SandboxManager.checkDependencies();
		if (dependencies.errors.length > 0) {
			await SandboxManager.reset().catch(() => undefined);
			throw new Error(`命令沙箱依赖不可用：${dependencies.errors.join("；")}`);
		}
	})().catch((error: unknown) => {
		ready = undefined;
		throw error;
	});
	return ready;
}

function canonical(path: string): string {
	try {
		return realpathSync.native(path);
	} catch {
		return resolve(path);
	}
}

function workspacePolicy(cwd: string, readRoots: readonly string[]) {
	const root = canonical(cwd);
	const tmpdir = join(root, ".sandbox-tmp");
	mkdirSync(tmpdir, { recursive: true });
	const filesystem: FilesystemConfig = {
		denyRead: deniedReadPaths(),
		allowRead: [...new Set([root, ...readRoots.map(canonical), ...pathDirs()])],
		allowWrite: [root],
		denyWrite: [],
	};
	return { filesystem, tmpdir };
}

/** Serialized because the runtime reads CLAUDE_CODE_TMPDIR while wrapping a command. */
function wrapWithWorkspaceTemp<T>(
	tmpdir: string,
	run: () => Promise<T>,
): Promise<T> {
	const next = wrapQueue.then(async () => {
		const previous = process.env.CLAUDE_CODE_TMPDIR;
		process.env.CLAUDE_CODE_TMPDIR = tmpdir;
		try {
			return await run();
		} finally {
			if (previous === undefined) delete process.env.CLAUDE_CODE_TMPDIR;
			else process.env.CLAUDE_CODE_TMPDIR = previous;
		}
	});
	wrapQueue = next.then(
		() => undefined,
		() => undefined,
	);
	return next;
}

function commandEnv(cwd: string): NodeJS.ProcessEnv {
	return {
		HOME: cwd,
		PATH: pathDirs().join(delimiter),
		LANG: process.env.LANG ?? "C.UTF-8",
		...(process.env.LC_ALL === undefined ? {} : { LC_ALL: process.env.LC_ALL }),
		...(process.env.TERM === undefined ? {} : { TERM: process.env.TERM }),
		...(process.env.USER === undefined ? {} : { USER: process.env.USER }),
		...(process.env.LOGNAME === undefined
			? {}
			: { LOGNAME: process.env.LOGNAME }),
	};
}

export function sandboxedBashOperations(
	cwd: string,
	readRoots: readonly string[],
): BashOperations {
	return {
		async exec(command, commandCwd, { onData, signal, timeout }) {
			await ensureSandbox();
			if (!existsSync(commandCwd))
				throw new Error(`工作目录不存在：${commandCwd}`);
			const { filesystem, tmpdir } = workspacePolicy(cwd, readRoots);
			const wrapped = await wrapWithWorkspaceTemp(tmpdir, () =>
				SandboxManager.wrapWithSandbox(
					command,
					undefined,
					{ filesystem },
					signal,
				),
			);
			return new Promise((resolvePromise, reject) => {
				const child = spawn(posixShell(), ["-c", wrapped], {
					cwd: commandCwd,
					env: commandEnv(commandCwd),
					detached: true,
					stdio: ["ignore", "pipe", "pipe"],
				});
				let settled = false;
				const finish = (fn: () => void) => {
					if (settled) return;
					settled = true;
					if (timeoutHandle !== undefined) clearTimeout(timeoutHandle);
					signal?.removeEventListener("abort", onAbort);
					fn();
				};
				let timeoutHandle: NodeJS.Timeout | undefined;
				const kill = () => {
					if (child.pid === undefined) return;
					try {
						process.kill(-child.pid, "SIGKILL");
					} catch {
						child.kill("SIGKILL");
					}
				};
				const onAbort = () => {
					kill();
					finish(() => reject(new Error("aborted")));
				};
				if (timeout !== undefined && timeout > 0) {
					timeoutHandle = setTimeout(() => {
						kill();
						finish(() => reject(new Error(`timeout:${timeout}`)));
					}, timeout * 1000);
				}
				child.stdout?.on("data", onData);
				child.stderr?.on("data", onData);
				signal?.addEventListener("abort", onAbort, { once: true });
				child.on("error", (error) => finish(() => reject(error)));
				child.on("close", (code) => {
					if (signal?.aborted) return onAbort();
					finish(() => resolvePromise({ exitCode: code }));
				});
			});
		},
	};
}

export function sandboxedBashTool(
	cwd: string,
	options: WorkspaceGuardOptions = {},
) {
	const local = createBashTool(cwd);
	const sandboxed = createBashTool(cwd, {
		operations: sandboxedBashOperations(cwd, options.readRoots ?? []),
		exposeSessionEnvironment: false,
	});
	return {
		...local,
		label: "bash",
		async execute(
			id: string,
			params: Parameters<typeof sandboxed.execute>[1],
			signal?: AbortSignal,
			onUpdate?: Parameters<typeof sandboxed.execute>[3],
		) {
			return sandboxed.execute(id, params, signal, onUpdate);
		},
	};
}
