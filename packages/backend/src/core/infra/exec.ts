import { spawn } from "node:child_process";

export interface RunOptions {
	readonly cwd: string;
	/** Kill the child process on timeout; five minutes by default. */
	readonly timeoutMs?: number;
	/** External cancel: kill the whole process group as soon as the run aborts. */
	readonly signal?: AbortSignal;
}

/** Enough for any real log tail; the rest is dropped instead of growing the heap. */
const OUTPUT_LIMIT = 256 * 1024;

/**
 * Run one command in a directory.
 *
 * Three details, all learned the hard way:
 * - `detached` gives its own process group, so a timeout kills the group and leaves no orphans
 * - listen for `error`, so failures like a missing bash settle the promise instead of hanging
 * - keep a bounded tail of the output, so one noisy command cannot exhaust memory
 */
export function run(
	command: string,
	options: RunOptions | string,
	timeoutMs = 300_000,
): Promise<string> {
	const resolved: RunOptions =
		typeof options === "string" ? { cwd: options, timeoutMs } : options;
	const limit = resolved.timeoutMs ?? 300_000;

	return new Promise((resolve, reject) => {
		const child = spawn("bash", ["-lc", command], {
			cwd: resolved.cwd,
			stdio: ["ignore", "pipe", "pipe"],
			detached: true,
		});

		// Decode on the stream, so a chunk boundary never splits a multi-byte character.
		child.stdout.setEncoding("utf8");
		child.stderr.setEncoding("utf8");

		let output = "";
		let dropped = 0;
		let settled = false;
		let onAbort: (() => void) | undefined;

		const finish = (error: Error | undefined, value?: string) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			if (onAbort !== undefined)
				resolved.signal?.removeEventListener("abort", onAbort);
			if (error) reject(error);
			else resolve(value ?? "");
		};

		const kill = (signal: NodeJS.Signals) => {
			if (child.pid === undefined) return;
			try {
				// A leading minus targets the whole process group, so npm/node grandchildren do not survive.
				process.kill(-child.pid, signal);
			} catch {
				child.kill(signal);
			}
		};

		const timer = setTimeout(() => {
			kill("SIGKILL");
			finish(new Error(`命令超时（${Math.round(limit / 1000)}s）：${command}`));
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
			kill("SIGKILL");
			finish(new Error(`命令被取消：${command}`));
		};
		if (resolved.signal?.aborted === true) {
			onAbort();
			return;
		}
		resolved.signal?.addEventListener("abort", onAbort, { once: true });

		child.on("error", (error: Error) => {
			finish(new Error(`命令无法执行：${command}（${error.message}）`));
		});

		child.on("close", (code) => {
			const text =
				dropped === 0 ? output : `…（已省略前 ${dropped} 字符）\n${output}`;
			if (code === 0) finish(undefined, text);
			else
				finish(
					new Error(`命令失败（${code}）：${command}\n${text.slice(-800)}`),
				);
		});
	});
}
