import { spawn } from "node:child_process";

export interface RunOptions {
	readonly cwd: string;
	/** Kill the child process on timeout; five minutes by default. */
	readonly timeoutMs?: number;
	/** External cancel: kill the whole process group as soon as the run aborts. */
	readonly signal?: AbortSignal;
}

/**
 * Run one command in a directory.
 *
 * Three details, all learned the hard way:
 * - `detached` gives its own process group, so a timeout kills the group and leaves no orphans
 * - listen for `error`, so failures like a missing bash settle the promise instead of hanging
 * - return the last 800 characters, keeping long logs out of the context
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

		let output = "";
		let settled = false;

		const finish = (error: Error | undefined, value?: string) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			resolved.signal?.removeEventListener("abort", () => undefined);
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

		child.stdout.on("data", (chunk: Buffer) => {
			output += chunk.toString();
		});
		child.stderr.on("data", (chunk: Buffer) => {
			output += chunk.toString();
		});

		const onAbort = () => {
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
			if (code === 0) finish(undefined, output);
			else
				finish(
					new Error(`命令失败（${code}）：${command}\n${output.slice(-800)}`),
				);
		});
	});
}
