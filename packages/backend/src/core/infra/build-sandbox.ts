import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import {
	type FilesystemConfig,
	SandboxManager,
	type SandboxRuntimeConfig,
} from "@anthropic-ai/sandbox-runtime";
import pLimit from "p-limit";
import { type RunOptions, run } from "./exec.ts";

let ready: Promise<void> | undefined;
const wrap = pLimit(1);

function pathDirs(): string[] {
	return (process.env.PATH ?? "")
		.split(delimiter)
		.filter((dir) => dir.length > 0)
		.map(canonical)
		.filter((dir) => existsSync(dir));
}

/** Linux and macOS share the same POSIX policy; paths that do not exist are ignored. */
function deniedReadPaths(): string[] {
	return [
		...new Set(
			[
				homedir(),
				"/tmp",
				"/private/tmp",
				"/Applications",
				"/Volumes",
				"/home",
				"/root",
			].map(canonical),
		),
	].filter((path) => existsSync(path));
}

function ensureSandbox(): Promise<void> {
	if (!SandboxManager.isSupportedPlatform())
		return Promise.reject(
			new Error("当前平台不支持操作系统级命令沙箱，已拒绝执行命令"),
		);
	ready ??= (async () => {
		const config: SandboxRuntimeConfig = {
			network: {
				allowedDomains: [],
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
			await SandboxManager.reset();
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

/** The sandbox library reads CLAUDE_CODE_TMPDIR at wrap time. Never change it while another build is wrapping. */
export async function runSandboxed(command: string, options: RunOptions) {
	options.signal?.throwIfAborted();
	await ensureSandbox();
	const root = realpathSync.native(options.cwd);
	const tmpdir = join(root, ".sandbox-tmp");
	mkdirSync(tmpdir, { recursive: true });
	const paths = pathDirs();
	const filesystem: FilesystemConfig = {
		denyRead: deniedReadPaths(),
		allowRead: [root, ...paths],
		allowWrite: [root],
		denyWrite: [],
	};
	const wrapped = await wrap(async () => {
		options.signal?.throwIfAborted();
		const previous = process.env.CLAUDE_CODE_TMPDIR;
		process.env.CLAUDE_CODE_TMPDIR = tmpdir;
		try {
			return await SandboxManager.wrapWithSandbox(
				command,
				undefined,
				{ filesystem },
				options.signal,
			);
		} finally {
			if (previous === undefined) delete process.env.CLAUDE_CODE_TMPDIR;
			else process.env.CLAUDE_CODE_TMPDIR = previous;
		}
	});
	return run(command, options, {
		wrapped,
		env: {
			HOME: root,
			TMPDIR: tmpdir,
			PATH: paths.join(delimiter),
			LANG: process.env.LANG ?? "C.UTF-8",
		},
	});
}

export async function buildVite(
	cwd: string,
	signal?: AbortSignal,
	preview?: string,
) {
	if (preview && !/^\.preview-[0-9a-f-]+$/u.test(preview))
		throw new Error("预览目录无效");
	const command = "node node_modules/vite/bin/vite.js build";
	await runSandboxed(preview ? `${command} --outDir ${preview}` : command, {
		cwd,
		...(signal ? { signal } : {}),
		timeoutMs: preview ? 120_000 : 300_000,
	});
}
