import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { Readable, Writable } from "node:stream";
import { StringDecoder } from "node:string_decoder";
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

const COMMAND_TIMEOUT_MS = 30_000;
/** Keeping a browser warm is cheap; starting one costs more than the check does. */
const IDLE_SHUTDOWN_MS = 5 * 60_000;
/** A browser that served this many pages is replaced rather than trusted to stay lean. */
const RECYCLE_CHECKS = 50;

const LAUNCH_FLAGS = [
	"--no-first-run",
	"--no-default-browser-check",
	"--disable-gpu",
	"--hide-scrollbars",
	"--mute-audio",
	"--metrics-recording-only",
	// Headless Chrome has no unlockable keychain; without these macOS keeps prompting for
	// "Chromium Safe Storage" on every throwaway profile.
	"--password-store=basic",
	"--use-mock-keychain",
	// Startup work no check can observe: extension installs, background network calls, sync and
	// the search-engine screen all happen before the first page renders.
	"--disable-extensions",
	"--disable-component-extensions-with-background-pages",
	"--disable-default-apps",
	"--disable-background-networking",
	"--disable-sync",
	"--no-service-autorun",
	"--disable-features=Translate,InterestFeedContentSuggestions,MediaRouter,OptimizationHints",
	// Containers often mount a 64 MB /dev/shm; Chrome would otherwise put shared memory there.
	"--disable-dev-shm-usage",
];

function candidates(): readonly string[] {
	return [
		// An explicit choice wins over discovery.
		process.env.CHROME_HEADLESS_SHELL_PATH,
		process.env.CHROME_PATH,
		// `@puppeteer/browsers install chrome-headless-shell` needs no further configuration: the
		// shell lives in a predictable cache and the newest build is used.
		...cachedHeadlessShells(),
		"/opt/chrome-headless-shell/chrome-headless-shell",
		"/usr/bin/chrome-headless-shell",
		"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
		"/Applications/Chromium.app/Contents/MacOS/Chromium",
		"/usr/bin/google-chrome",
		"/usr/bin/chromium",
	].filter(
		(path): path is string => typeof path === "string" && path.length > 0,
	);
}

/**
 * Where `@puppeteer/browsers` writes the browser it downloads: an explicit
 * `PUPPETEER_CACHE_DIR`, then the per-platform default puppeteer cache. The setup script uses
 * the same list, so an install and the runtime never disagree about the location.
 */
function browserCacheRoots(): readonly string[] {
	const localAppData = process.env.LOCALAPPDATA;
	return [
		process.env.PUPPETEER_CACHE_DIR,
		join(homedir(), ".cache", "puppeteer"),
		join(homedir(), "Library", "Caches", "puppeteer"),
		localAppData === undefined ? undefined : join(localAppData, "puppeteer"),
	].filter(
		(root): root is string => typeof root === "string" && root.length > 0,
	);
}

/**
 * Headless shells installed by `@puppeteer/browsers`, newest first.
 *
 * The shell is the same Blink engine without the browser UI, so it starts faster and needs no
 * `--headless` switch; a machine that installed it should never fall back to full Chrome.
 */
function cachedHeadlessShells(): readonly string[] {
	const binary =
		process.platform === "win32"
			? "chrome-headless-shell.exe"
			: "chrome-headless-shell";
	const roots = browserCacheRoots();
	const found: {
		readonly version: readonly number[];
		readonly path: string;
	}[] = [];
	for (const root of roots) {
		const base = join(root, "chrome-headless-shell");
		if (!existsSync(base)) continue;
		for (const build of readdirSync(base, { withFileTypes: true })) {
			if (!build.isDirectory()) continue;
			// Build directories are `<platform>-<version>`, e.g. `mac_arm-159.0.8154.59`.
			const version = (build.name.split("-").at(-1) ?? "")
				.split(".")
				.map(Number);
			if (version.length === 0 || version.some((part) => Number.isNaN(part)))
				continue;
			const directory = join(base, build.name);
			for (const entry of readdirSync(directory, { withFileTypes: true })) {
				if (
					!entry.isDirectory() ||
					!entry.name.startsWith("chrome-headless-shell-")
				)
					continue;
				const path = join(directory, entry.name, binary);
				if (existsSync(path)) found.push({ version, path });
			}
		}
	}
	return found
		.sort((a, b) => compareVersions(b.version, a.version))
		.map((item) => item.path);
}

function compareVersions(a: readonly number[], b: readonly number[]): number {
	for (let index = 0; index < Math.max(a.length, b.length); index++) {
		const difference = (a[index] ?? 0) - (b[index] ?? 0);
		if (difference !== 0) return difference;
	}
	return 0;
}

function findChrome(executable?: string): string {
	const found = [executable, ...candidates()]
		.filter((path): path is string => !!path)
		.find((path) => existsSync(path));
	if (!found)
		throw new Error(
			"找不到 Chrome；用 CHROME_PATH 或 CHROME_HEADLESS_SHELL_PATH 指定可执行文件",
		);
	return found;
}

type Listener = (params: Record<string, unknown>) => void;

interface WireMessage {
	id?: number;
	method?: string;
	params?: Record<string, unknown>;
	sessionId?: string;
	result?: unknown;
	error?: { message?: string };
}

interface PendingCommand {
	resolve: (value: unknown) => void;
	reject: (error: Error) => void;
	timer: NodeJS.Timeout;
	/** Page commands must fail with the page they were sent to. */
	sessionId: string | undefined;
}

/**
 * One Chrome process, reached over `--remote-debugging-pipe` (commands on fd 3, events on fd 4).
 *
 * A pipe avoids the debug port, the `/json/list` roundtrip and the "DevTools listening on"
 * banner race; every check still gets its own browser context, so pages stay isolated.
 */
/** Every browser that is not stopped yet, so process exit can kill them synchronously. */
const live = new Set<BrowserHost>();

class BrowserHost {
	static async start(executable: string): Promise<BrowserHost> {
		sweepOrphans();
		const profile = mkdtempSync(join(tmpdir(), `wb-chrome-${process.pid}-`));
		const child = spawn(
			executable,
			[
				...LAUNCH_FLAGS,
				"--remote-debugging-pipe",
				`--user-data-dir=${profile}`,
				// chrome-headless-shell is already headless; --headless=new only prints a second banner.
				...(executable.includes("chrome-headless-shell")
					? []
					: ["--headless=new"]),
				"about:blank",
			],
			{
				stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"],
				detached: true,
			},
		);

		try {
			const host = new BrowserHost(executable, profile, child);
			await host.send<unknown>(undefined, "Browser.getVersion");
			return host;
		} catch (error) {
			killGroup(child);
			removeProfile(profile);
			throw error;
		}
	}

	readonly #executable: string;
	readonly #profile: string;
	readonly #child: ChildProcess;
	readonly #commands: Writable;
	readonly #events: Readable;
	readonly #decoder = new StringDecoder("utf8");
	#buffer = "";
	#nextId = 1;
	#pending = new Map<number, PendingCommand>();
	#listeners = new Map<string, Set<Listener>>();
	#stderr = "";
	#checks = 0;
	#closed = false;

	constructor(executable: string, profile: string, child: ChildProcess) {
		// A failed spawn reports here rather than through exit, and an unhandled 'error' event
		// would take the whole process down.
		child.on("error", (error) =>
			this.#fail(`浏览器启动失败：${error.message}`),
		);
		live.add(this);

		const commands = child.stdio[3];
		const events = child.stdio[4];
		if (!(commands instanceof Writable) || !(events instanceof Readable))
			throw new Error("CDP 管道没有建立");

		this.#executable = executable;
		this.#profile = profile;
		this.#child = child;
		this.#commands = commands;
		this.#events = events;

		child.stderr?.on("data", (chunk: Buffer) => {
			this.#stderr = `${this.#stderr}${chunk.toString()}`.slice(-2000);
		});
		events.on("data", (chunk: Buffer) =>
			this.#receive(this.#decoder.write(chunk)),
		);
		events.on("end", () => this.#fail("CDP 管道已关闭"));
		commands.on("error", () => this.#fail("CDP 管道写入失败"));
		child.on("exit", (code) => {
			const last = this.#stderr.trim().split("\n").at(-1);
			this.#fail(
				`Chrome 退出（code ${code ?? "signal"}）${last ? `：${last}` : ""}`,
			);
		});
	}

	get executable(): string {
		return this.#executable;
	}

	get closed(): boolean {
		return this.#closed;
	}

	get checks(): number {
		return this.#checks;
	}

	send<T>(
		sessionId: string | undefined,
		method: string,
		params: Record<string, unknown> = {},
	): Promise<T> {
		if (this.#closed) return Promise.reject(new Error("浏览器已关闭"));

		const id = this.#nextId++;
		return new Promise<T>((resolve, reject) => {
			const timer = setTimeout(() => {
				this.#pending.delete(id);
				reject(new Error(`CDP 调用超时：${method}`));
			}, COMMAND_TIMEOUT_MS);
			timer.unref();

			this.#pending.set(id, {
				resolve: resolve as (value: unknown) => void,
				reject,
				timer,
				sessionId,
			});

			const wire = JSON.stringify(
				sessionId === undefined
					? { id, method, params }
					: { id, method, params, sessionId },
			);
			try {
				this.#commands.write(`${wire}\0`);
			} catch (error) {
				this.#pending.delete(id);
				clearTimeout(timer);
				reject(error instanceof Error ? error : new Error("CDP 管道写入失败"));
			}
		});
	}

	subscribe(sessionId: string, method: string, handler: Listener): () => void {
		const key = `${sessionId}\0${method}`;
		const handlers = this.#listeners.get(key) ?? new Set<Listener>();
		handlers.add(handler);
		this.#listeners.set(key, handlers);
		return () => {
			handlers.delete(handler);
			if (handlers.size === 0) this.#listeners.delete(key);
		};
	}

	async openPage(): Promise<PageSession> {
		const { browserContextId } = await this.send<{ browserContextId: string }>(
			undefined,
			"Target.createBrowserContext",
		);
		const { targetId } = await this.send<{ targetId: string }>(
			undefined,
			"Target.createTarget",
			{ url: "about:blank", browserContextId },
		);
		const { sessionId } = await this.send<{ sessionId: string }>(
			undefined,
			"Target.attachToTarget",
			{ targetId, flatten: true },
		);
		return new PageSession(this, sessionId, targetId, browserContextId);
	}

	/** Close the page, its context and its target; a browser that cannot is recycled. */
	async closePage(page: PageSession): Promise<void> {
		const steps: readonly (readonly [string, Record<string, unknown>])[] = [
			["Target.detachFromTarget", { sessionId: page.sessionId }],
			["Target.closeTarget", { targetId: page.targetId }],
			["Target.disposeBrowserContext", { browserContextId: page.contextId }],
		];

		for (const [method, params] of steps) {
			try {
				await this.send(undefined, method, params);
			} catch {
				// A browser that cannot close its own page would leak targets and memory for every
				// later check. Drop it here; the next check starts a fresh process.
				await this.stop();
				return;
			}
		}
		this.#checks += 1;
	}

	async stop(): Promise<void> {
		this.#fail("浏览器已关闭");
		killGroup(this.#child);
		// The profile may still be locked right after the kill; a failed cleanup must not hide the
		// original error, and the system cleans the temporary directory either way.
		removeProfile(this.#profile);
		this.#commands.destroy();
		this.#events.destroy();
	}

	/** Last resort for process exit, where only synchronous cleanup can run. */
	killNow(): void {
		this.#closed = true;
		killGroup(this.#child);
		removeProfile(this.#profile);
	}

	#receive(text: string): void {
		this.#buffer += text;
		for (;;) {
			const end = this.#buffer.indexOf("\0");
			if (end < 0) return;
			const raw = this.#buffer.slice(0, end);
			this.#buffer = this.#buffer.slice(end + 1);
			if (raw.length === 0) continue;
			this.#dispatch(raw);
		}
	}

	#dispatch(raw: string): void {
		let message: WireMessage;
		try {
			message = JSON.parse(raw) as WireMessage;
		} catch {
			this.#fail("CDP 消息无法解析");
			return;
		}

		if (message.id !== undefined) {
			const pending = this.#pending.get(message.id);
			if (!pending) return;
			this.#pending.delete(message.id);
			clearTimeout(pending.timer);
			if (message.error)
				pending.reject(new Error(message.error.message ?? "CDP 调用失败"));
			else pending.resolve(message.result);
			return;
		}

		const { method, params } = message;
		if (!method) return;

		if (method === "Target.detachedFromTarget") {
			const detached = params?.sessionId;
			if (typeof detached === "string")
				this.#failSession(detached, "页面已被分离");
		}

		const key = `${message.sessionId ?? ""}\0${method}`;
		for (const handler of this.#listeners.get(key) ?? []) handler(params ?? {});
	}

	#fail(reason: string): void {
		if (this.#closed) return;
		this.#closed = true;
		live.delete(this);
		for (const [, pending] of this.#pending) {
			clearTimeout(pending.timer);
			pending.reject(new Error(reason));
		}
		this.#pending.clear();
		this.#listeners.clear();
	}

	#failSession(sessionId: string, reason: string): void {
		for (const [id, pending] of this.#pending) {
			if (pending.sessionId !== sessionId) continue;
			this.#pending.delete(id);
			clearTimeout(pending.timer);
			pending.reject(new Error(reason));
		}
	}
}

/** A page inside its own browser context: cookies, storage and cache never outlive the check. */
class PageSession implements ChromeSession {
	readonly #host: BrowserHost;
	readonly #session: string;
	readonly #target: string;
	readonly #context: string;
	#closed = false;

	constructor(
		host: BrowserHost,
		sessionId: string,
		targetId: string,
		browserContextId: string,
	) {
		this.#host = host;
		this.#session = sessionId;
		this.#target = targetId;
		this.#context = browserContextId;
	}

	get sessionId(): string {
		return this.#session;
	}

	get targetId(): string {
		return this.#target;
	}

	get contextId(): string {
		return this.#context;
	}

	send<T>(method: string, params?: Record<string, unknown>): Promise<T> {
		return this.#host.send<T>(this.#session, method, params);
	}

	on(
		method: string,
		handler: (params: Record<string, unknown>) => void,
	): () => void {
		return this.#host.subscribe(this.#session, method, handler);
	}

	async close(): Promise<void> {
		if (this.#closed) return;
		this.#closed = true;
		await this.#host.closePage(this);
	}
}

function killGroup(child: ChildProcess): void {
	if (child.pid === undefined) return;
	// Chrome forks renderers, so killing only the parent leaves orphans behind.
	try {
		process.kill(-child.pid, "SIGKILL");
	} catch {
		child.kill("SIGKILL");
	}
}

let swept = false;

/**
 * Browsers this process starts are cleaned up on exit, but a SIGKILL, an OOM kill or a crashed
 * test worker leaves the detached group and its throwaway profile behind. Every profile carries
 * the pid that created it, so the next run can tell a live owner from a dead one and finish the
 * job: kill whatever still points at that profile, then delete it.
 */
function sweepOrphans(): void {
	if (swept) return;
	swept = true;
	let names: string[];
	try {
		names = readdirSync(tmpdir());
	} catch {
		return;
	}
	for (const name of names) {
		if (!name.startsWith("wb-chrome-")) continue;
		const owner = Number(name.split("-")[2]);
		if (owner === process.pid || isAlive(owner)) continue;
		const profile = join(tmpdir(), name);
		killProfileUsers(profile);
		removeProfile(profile);
	}
}

function isAlive(pid: number): boolean {
	if (!Number.isSafeInteger(pid) || pid <= 0) return false;
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
}

/** Chrome records its profile in the command line, so the leftover group is findable by path. */
function killProfileUsers(profile: string): void {
	if (process.platform === "win32") return;
	let listing: string;
	try {
		listing = execFileSync("ps", ["-Ao", "pid=,command="], {
			encoding: "utf8",
			timeout: 5000,
		});
	} catch {
		return;
	}
	const marker = `--user-data-dir=${profile}`;
	for (const line of listing.split("\n")) {
		if (!line.includes(marker)) continue;
		const pid = Number(line.trim().split(/\s+/u)[0]);
		if (!Number.isSafeInteger(pid) || pid === process.pid) continue;
		try {
			process.kill(pid, "SIGKILL");
		} catch {
			// Already gone.
		}
	}
}

function removeProfile(profile: string): void {
	try {
		rmSync(profile, { recursive: true, force: true });
	} catch {
		// Leave the temporary directory to the system.
	}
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
 * Stop the pooled browser. The pool keeps one process alive for the whole server lifetime, so a
 * script that finishes with a check must say so; only call this once every check has settled.
 */
export async function closeBrowsers(): Promise<void> {
	if (idleTimer !== undefined) {
		clearTimeout(idleTimer);
		idleTimer = undefined;
	}
	const stale = pooled;
	pooled = undefined;
	await stale?.host.stop();
}

interface PooledBrowser {
	readonly executable: string;
	readonly host: BrowserHost;
}

let pooled: PooledBrowser | undefined;
let starting:
	| { readonly executable: string; readonly done: Promise<BrowserHost> }
	| undefined;
let idleTimer: NodeJS.Timeout | undefined;
let active = 0;

/**
 * Start a headless system Chrome and connect over CDP, or hand back the warm one.
 *
 * No playwright dependency: Node ships WebSocket, and CDP over a pipe needs neither a port nor
 * a package.
 */
export async function withChrome<T>(
	fn: (session: ChromeSession) => Promise<T>,
	executable?: string,
): Promise<T> {
	return browsers.run(async () => {
		const session = await openPage(executable);
		active += 1;
		if (idleTimer !== undefined) {
			clearTimeout(idleTimer);
			idleTimer = undefined;
		}

		try {
			return await fn(session);
		} finally {
			await session.close();
			active -= 1;
			if (active === 0) scheduleIdleShutdown();
		}
	});
}

async function openPage(executable?: string): Promise<PageSession> {
	const host = await acquireHost(executable);
	return host.openPage();
}

async function acquireHost(executable?: string): Promise<BrowserHost> {
	const binary = findChrome(executable);

	if (
		pooled !== undefined &&
		!pooled.host.closed &&
		pooled.executable === binary &&
		pooled.host.checks < RECYCLE_CHECKS
	)
		return pooled.host;

	if (starting !== undefined && starting.executable === binary)
		return starting.done;

	const stale = pooled;
	pooled = undefined;
	if (stale !== undefined) await stale.host.stop();
	if (starting !== undefined) await starting.done.catch(() => undefined);

	const done = BrowserHost.start(binary).then((host) => {
		pooled = { executable: binary, host };
		return host;
	});
	starting = { executable: binary, done };
	try {
		return await done;
	} finally {
		if (starting?.done === done) starting = undefined;
	}
}

function scheduleIdleShutdown(): void {
	if (idleTimer !== undefined) clearTimeout(idleTimer);
	idleTimer = setTimeout(() => {
		idleTimer = undefined;
		if (active > 0) return;
		const stale = pooled;
		pooled = undefined;
		void stale?.host.stop();
	}, IDLE_SHUTDOWN_MS);
	idleTimer.unref();
}

// Browsers are detached by design, so nobody else would stop them when the server exits.
process.once("exit", () => {
	for (const host of live) host.killNow();
	live.clear();
});
