import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	type BrowserPool,
	createBrowserPool,
	defaultBrowserConcurrency,
} from "./browser-pool.ts";

/** Browser session exposing only the CDP surface we need. */
export interface ChromeSession {
	send<T = unknown>(
		method: string,
		params?: Record<string, unknown>,
	): Promise<T>;
	/** Subscribe to a CDP event (messages without an id). Returns the unsubscribe function. */
	on(
		method: string,
		handler: (params: Record<string, unknown>) => void,
	): () => void;
	close(): Promise<void>;
}

const CANDIDATES = [
	process.env.CHROME_PATH,
	// The headless shell is the same Blink engine without the browser UI: smaller and faster
	// for screenshots, layout and accessibility checks. Full Chrome remains the fallback.
	process.env.CHROME_HEADLESS_SHELL_PATH,
	"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
	"/Applications/Chromium.app/Contents/MacOS/Chromium",
	"/usr/bin/google-chrome",
	"/usr/bin/chromium",
].filter((path): path is string => typeof path === "string" && path.length > 0);

function findChrome(executable?: string): string {
	const found = [executable, ...CANDIDATES]
		.filter((path): path is string => !!path)
		.find((path) => existsSync(path));
	if (!found)
		throw new Error(
			"找不到 Chrome；用 CHROME_PATH 或 CHROME_HEADLESS_SHELL_PATH 指定可执行文件",
		);
	return found;
}

/**
 * Every browser in this process goes through one pool: the cap is per machine, not per check.
 * Replacing it is safe at startup; a check already running keeps its own slot until it finishes.
 */
let browsers: BrowserPool = createBrowserPool(defaultBrowserConcurrency());

export function limitBrowsers(concurrency: number): void {
	browsers = createBrowserPool(concurrency);
}

/**
 * Start a headless system Chrome and connect to CDP over a native WebSocket.
 *
 * No playwright dependency: Node 26 ships WebSocket, which is enough.
 */
export async function withChrome<T>(
	fn: (session: ChromeSession) => Promise<T>,
	executable?: string,
): Promise<T> {
	return browsers.run(() => launchChrome(fn, executable));
}

async function launchChrome<T>(
	fn: (session: ChromeSession) => Promise<T>,
	executable?: string,
): Promise<T> {
	const profile = mkdtempSync(join(tmpdir(), "wb-chrome-"));
	const browser = findChrome(executable);
	// chrome-headless-shell is already headless; --headless=new only prints a second banner.
	const headlessArgs = browser.includes("chrome-headless-shell")
		? []
		: ["--headless=new"];
	const child = spawn(
		browser,
		[
			...headlessArgs,
			"--remote-debugging-port=0",
			`--user-data-dir=${profile}`,
			"--no-first-run",
			"--no-default-browser-check",
			"--disable-gpu",
			"--hide-scrollbars",
			// Headless Chrome has no unlockable keychain; without these macOS keeps
			// prompting for "Chromium Safe Storage" on every throwaway profile.
			"--password-store=basic",
			"--use-mock-keychain",
			"about:blank",
		],
		{ stdio: ["ignore", "ignore", "pipe"], detached: true },
	);

	try {
		const endpoint = await waitForEndpoint(child);
		const target = await firstPageTarget(endpoint);
		const session = await connect(target);
		try {
			return await fn(session);
		} finally {
			await session.close();
		}
	} finally {
		// Kill the whole process group: Chrome forks renderers, so killing only the parent leaves orphans.
		if (child.pid !== undefined) {
			try {
				process.kill(-child.pid, "SIGKILL");
			} catch {
				child.kill("SIGKILL");
			}
		}
		// The profile may still be locked right after the kill; a failed cleanup must not hide the original error.
		try {
			rmSync(profile, { recursive: true, force: true });
		} catch {
			// Leave the temporary directory to the system.
		}
	}
}

/** Read "DevTools listening on ws://…" from stderr to get the actual port. */
function waitForEndpoint(child: ChildProcess): Promise<string> {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(
			() => reject(new Error("Chrome 启动超时")),
			15_000,
		);

		child.stderr?.on("data", (chunk: Buffer) => {
			const match = /DevTools listening on (ws:\/\/[^\s]+)/u.exec(
				chunk.toString(),
			);
			if (!match?.[1]) return;
			clearTimeout(timer);

			const url = new URL(match[1]);
			resolve(`http://${url.host}`);
		});

		child.on("exit", (code) => {
			clearTimeout(timer);
			reject(new Error(`Chrome 提前退出（code ${code}）`));
		});
	});
}

async function firstPageTarget(endpoint: string): Promise<string> {
	const response = await fetch(`${endpoint}/json/list`, {
		signal: AbortSignal.timeout(10_000),
	});
	if (!response.ok)
		throw new Error(`取页面 target 失败：HTTP ${response.status}`);
	const targets = (await response.json()) as {
		type: string;
		webSocketDebuggerUrl?: string;
	}[];
	const page = targets.find(
		(target) => target.type === "page" && target.webSocketDebuggerUrl,
	);
	if (!page?.webSocketDebuggerUrl) throw new Error("没有可用的页面 target");
	return page.webSocketDebuggerUrl;
}

function connect(wsUrl: string): Promise<ChromeSession> {
	return new Promise((resolve, reject) => {
		const socket = new WebSocket(wsUrl);
		let nextId = 1;
		const pending = new Map<
			number,
			{ resolve: (value: unknown) => void; reject: (e: Error) => void }
		>();
		const listeners = new Map<
			string,
			Set<(params: Record<string, unknown>) => void>
		>();

		socket.addEventListener("message", (event) => {
			const message = JSON.parse(String(event.data)) as {
				id?: number;
				result?: unknown;
				error?: { message?: string };
			};
			if (message.id === undefined) {
				const { method, params } = message as {
					method?: string;
					params?: Record<string, unknown>;
				};
				if (method) {
					for (const handler of listeners.get(method) ?? [])
						handler(params ?? {});
				}
				return;
			}

			const entry = pending.get(message.id);
			if (!entry) return;
			pending.delete(message.id);

			if (message.error)
				entry.reject(new Error(message.error.message ?? "CDP 调用失败"));
			else entry.resolve(message.result);
		});

		let closed = false;
		const failAll = (reason: string) => {
			for (const [id, entry] of pending) {
				pending.delete(id);
				entry.reject(new Error(reason));
			}
			closed = true;
		};

		socket.addEventListener("close", () => {
			failAll("CDP 连接已关闭");
			reject(new Error("CDP 连接已关闭"));
		});

		socket.addEventListener("error", () => {
			failAll("CDP 连接失败");
			reject(new Error("CDP 连接失败"));
		});
		socket.addEventListener("open", () => {
			resolve({
				send<T>(
					method: string,
					params: Record<string, unknown> = {},
				): Promise<T> {
					if (closed) return Promise.reject(new Error("CDP 连接已关闭"));
					const id = nextId++;
					return new Promise<T>((done, fail) => {
						pending.set(id, {
							resolve: done as (value: unknown) => void,
							reject: fail,
						});
						socket.send(JSON.stringify({ id, method, params }));
					});
				},
				on(method, handler) {
					const set = listeners.get(method) ?? new Set();
					set.add(handler);
					listeners.set(method, set);
					return () => set.delete(handler);
				},
				close: () =>
					new Promise<void>((done) => {
						// A closed socket never emits close again, so resolve immediately instead of hanging forever.
						if (closed || socket.readyState === WebSocket.CLOSED) {
							closed = true;
							done();
							return;
						}
						socket.addEventListener("close", () => done(), { once: true });
						socket.close();
					}),
			});
		});
	});
}
