import { spawn } from "node:child_process";
import { hasCode } from "../../utils/errors.ts";

export interface RunOptions {
	readonly cwd: string;
	/** Kill the child process on timeout; five minutes by default. */
	readonly timeoutMs?: number;
	/** External cancel: kill the whole process group as soon as the run aborts. */
	readonly signal?: AbortSignal;
}

/** Enough for any real log tail; the rest is dropped instead of growing the heap. */
const OUTPUT_LIMIT = 256 * 1024;

/** A build or install gets this long before the command is killed. */
const DEFAULT_TIMEOUT_MS = 300_000;

/**
 * Run one command in a directory through bash without replacing the caller's PATH.
 * Commands get a process group; cancellation settles after the process closes, so
 * descendants cannot keep output pipes open.
 */
export function run(
	command: string,
	options: RunOptions,
	sandbox?: { wrapped: string; env: NodeJS.ProcessEnv },
): Promise<string> {
	const limit = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	if (options.signal?.aborted)
		return Promise.reject(new Error(`命令被取消：${command}`));

	return new Promise((resolve, reject) => {
		const child = spawn(sandbox?.wrapped ?? command, [], {
			env: sandbox?.env,
			cwd: options.cwd,
			stdio: ["ignore", "pipe", "pipe"],
			shell: "bash",
			detached: true,
		});

		// Decode on the stream, so a chunk boundary never splits a multi-byte character.
		child.stdout.setEncoding("utf8");
		child.stderr.setEncoding("utf8");

		let output = "";
		let dropped = 0;
		let settled = false;
		let stopping: Error | undefined;
		let onAbort: (() => void) | undefined;

		const finish = (error: Error | undefined, value?: string) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			if (onAbort !== undefined)
				options.signal?.removeEventListener("abort", onAbort);
			if (error) reject(error);
			else resolve(value ?? "");
		};

		const stop = (error: Error) => {
			if (settled || stopping) return;
			stopping = error;
			clearTimeout(timer);
			if (child.pid === undefined || child.exitCode !== null) return;
			try {
				process.kill(-child.pid, "SIGKILL");
			} catch (cause) {
				if (!hasCode(cause, "ESRCH"))
					finish(new Error(`无法终止命令进程组：${command}`, { cause }));
			}
		};

		const timer = setTimeout(() => {
			stop(new Error(`命令超时（${Math.round(limit / 1000)}s）：${command}`));
		}, limit);

		const collect = (chunk: string) => {
			output += chunk;
			// Trim only past twice the limit: amortised, and the tail stays intact.
			if (output.length > OUTPUT_LIMIT * 2) {
				dropped += output.length - OUTPUT_LIMIT;
				output = output.slice(-OUTPUT_LIMIT);
			}
		};
		child.stdout.on("data", collect);
		child.stderr.on("data", collect);

		onAbort = () => {
			stop(new Error(`命令被取消：${command}`));
		};
		if (options.signal?.aborted === true) {
			onAbort();
			return;
		}
		options.signal?.addEventListener("abort", onAbort, { once: true });

		child.on("error", (error: Error) => {
			finish(new Error(`命令无法执行：${command}（${error.message}）`));
		});

		child.on("close", (code) => {
			if (stopping) {
				finish(stopping);
				return;
			}
			const text =
				dropped === 0 ? output : `…（已省略前 ${dropped} 字符）\n${output}`;
			if (code === 0) finish(undefined, text);
			else
				finish(
					new Error(`命令失败（${code}）：${command}\n${text.slice(-4000)}`),
				);
		});
	});
}
