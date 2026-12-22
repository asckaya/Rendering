import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import pLimit from "p-limit";
import type { Browser, BrowserContext, CDPSession } from "puppeteer-core";
import { capacity } from "../capacity.ts";

/**
 * The CDP surface the checks use, typed by puppeteer's protocol mapping.
 *
 * Checks speak CDP directly (emulation, screenshots, runtime events); puppeteer owns the browser
 * process, the transport and the cleanup, so this module only decides lifetime and concurrency.
 */
export interface ChromeSession {
	readonly send: CDPSession["send"];
	readonly on: CDPSession["on"];
}

/** A hung renderer must not hold a check slot forever. */
const COMMAND_TIMEOUT_MS = 30_000;
/** Idle browsers are memory; a server between runs does not need one. */
const IDLE_SHUTDOWN_MS = 5 * 60_000;

const limit = pLimit(defaultBrowserConcurrency());
let puppet: Promise<typeof import("puppeteer-core")> | undefined;
let running: Promise<Browser> | undefined;
let idle: NodeJS.Timeout | undefined;
let active = 0;

/** Browsers this worker may keep: a check holds a real renderer, so the count follows the cores. */
export function defaultBrowserConcurrency(cores?: number): number {
	return capacity(cores).browsers;
}

/** Every browser in this process goes through one cap: it is per machine, not per run. */
export function limitBrowsers(concurrency: number): void {
	limit.concurrency = Math.max(1, Math.floor(concurrency));
}

/** A Playwright process occupies the same capacity as an automated browser check. */
export function reserveBrowser(signal?: AbortSignal) {
	const acquired = Promise.withResolvers<void>();
	const released = Promise.withResolvers<void>();
	const cancel = () => {
		acquired.reject(signal?.reason);
		released.resolve();
	};
	signal?.addEventListener("abort", cancel, { once: true });
	if (signal?.aborted) cancel();
	void limit(async () => {
		acquired.resolve();
		await released.promise;
	});
	return {
		ready: acquired.promise,
		release() {
			signal?.removeEventListener("abort", cancel);
			released.resolve();
		},
	};
}

/**
 * Run `fn` against a page in its own browser context.
 *
 * Chrome is started on first use and reused, because process start, profile init and the first
 * paint cost more than the checks themselves; the context is fresh per call, so two runs never
 * share cookies, storage or service workers.
 */
export function withChrome<T>(
	fn: (session: ChromeSession) => Promise<T>,
): Promise<T> {
	return limit(async () => {
		active += 1;
		stopIdleShutdown();

		try {
			const context = await (await browser()).createBrowserContext();
			const page = await context.newPage();
			const session: ChromeSession = await page.createCDPSession();
			let failed: unknown;

			try {
				return await fn(session);
			} catch (error) {
				failed = error;
				throw error;
			} finally {
				await closeContext(context, failed);
			}
		} finally {
			active -= 1;
			if (active === 0) scheduleIdleShutdown();
		}
	});
}

/** Stop the pooled browser. A script that ran its last check calls this instead of idling out. */
export async function closeBrowsers(): Promise<void> {
	stopIdleShutdown();
	const current = running;
	running = undefined;
	if (current === undefined) return;
	const instance = await current.catch(() => undefined);
	await instance?.close();
}

/**
 * Closing a context fails only when the browser is gone, and then the check's own error is the one
 * that explains what happened; a successful check still reports the cleanup failure.
 */
async function closeContext(
	context: BrowserContext,
	failure: unknown,
): Promise<void> {
	try {
		await context.close();
	} catch (error) {
		if (failure === undefined) throw error;
	}
}

function browser(): Promise<Browser> {
	running ??= start().then(
		(instance) => {
			instance.once("disconnected", () => {
				running = undefined;
			});
			return instance;
		},
		(error: unknown) => {
			running = undefined;
			throw error;
		},
	);
	return running;
}

/**
 * `puppeteer-core` ships no browser of its own: the shell comes from puppeteer's cache, which
 * `bun run setup:browser` fills, unless `PUPPETEER_EXECUTABLE_PATH` names one.
 */
async function start(): Promise<Browser> {
	const { default: puppeteer } = await puppeteerSdk();
	return puppeteer.launch({
		executablePath: await chromeHeadlessShellExecutable(),
		// chrome-headless-shell: same Blink engine, none of the browser UI.
		headless: "shell",
		pipe: true,
		protocolTimeout: COMMAND_TIMEOUT_MS,
	});
}

/** The newest installed shell wins; a stale build next to a fresh one is not an error. */
export async function chromeHeadlessShellExecutable(): Promise<string> {
	const configured = process.env.PUPPETEER_EXECUTABLE_PATH;
	if (configured !== undefined && configured.length > 0) {
		if (!existsSync(configured))
			throw new Error(
				`PUPPETEER_EXECUTABLE_PATH 指向的浏览器不存在：${configured}`,
			);
		return configured;
	}
	const {
		Browser: build,
		getInstalledBrowsers,
		getVersionComparator,
	} = await import("@puppeteer/browsers");
	const shell = build.CHROMEHEADLESSSHELL;
	const newest = (await getInstalledBrowsers({ cacheDir: puppeteerCache() }))
		.filter((browser) => browser.browser === shell)
		.sort((left, right) =>
			getVersionComparator(shell)(right.buildId, left.buildId),
		)[0];

	if (newest === undefined)
		throw new Error(
			"没有安装 chrome-headless-shell：运行 bun run setup:browser",
		);
	return newest.executablePath;
}

function puppeteerCache(): string {
	const configured = process.env.PUPPETEER_CACHE_DIR;
	if (configured !== undefined && configured.length > 0) return configured;
	return join(homedir(), ".cache", "puppeteer");
}

/** Loading puppeteer costs ~300 ms and 20 MB; a server that never checks a page does not pay it. */
function puppeteerSdk(): Promise<typeof import("puppeteer-core")> {
	puppet ??= import("puppeteer-core");
	return puppet;
}

function stopIdleShutdown(): void {
	if (idle === undefined) return;
	clearTimeout(idle);
	idle = undefined;
}

function scheduleIdleShutdown(): void {
	if (idle !== undefined) return;
	idle = setTimeout(() => {
		idle = undefined;
		void closeBrowsers();
	}, IDLE_SHUTDOWN_MS);
	idle.unref();
}
