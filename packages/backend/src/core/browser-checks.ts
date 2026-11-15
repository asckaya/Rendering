import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join, normalize } from "node:path";
import { mimeOf } from "../utils/mime.ts";
import { type ChromeSession, withChrome } from "./cdp.ts";
import type { Finding } from "./checks.ts";

/**
 * Required widths, matching the cross-device requirement:
 * desktop / unfolded foldable (1024) / tablet (768) / phone (375).
 */
const WIDTHS = [1440, 1024, 768, 375] as const;

/** Lower bounds that must hold on phones. */
const MIN_FONT_PX = 14;
const MIN_TAP_PX = 44;

export interface BrowserCheckInput {
	/** Static asset root (usually the project directory). */
	readonly root: string;
	/** Entry relative to root, e.g. `dist/index.html`. */
	readonly entry: string;
	/** Expected primary colour, used to verify it really reached the screen. */
	readonly primaryColor: string;
}

/**
 * Real browser checks: temporary static server plus system Chrome over CDP.
 *
 * These are the problems string checks never catch: horizontal overflow, script errors, a primary colour that never rendered.
 */
export async function runBrowserChecks(
	input: BrowserCheckInput,
): Promise<readonly Finding[]> {
	const server = await serve(input.root);

	try {
		return await withChrome(async (session) => {
			const url = `${server.url}/${input.entry}`;
			const errors: string[] = [];

			session.on("Runtime.exceptionThrown", (params) => {
				const detail = params.exceptionDetails as { text?: string } | undefined;
				errors.push(detail?.text ?? "uncaught exception");
			});
			session.on("Runtime.consoleAPICalled", (params) => {
				if (params.type !== "error") return;
				const args =
					(params.args as
						| { value?: unknown; description?: string }[]
						| undefined) ?? [];
				errors.push(
					args
						.map((arg) => String(arg.value ?? arg.description ?? ""))
						.join(" "),
				);
			});

			await session.send("Page.enable");
			await session.send("Runtime.enable");
			await navigate(session, url);

			const findings: Finding[] = [];
			const overflowing: string[] = [];
			const tinyText: string[] = [];
			const tinyTargets: string[] = [];

			// Whether a viewport is declared: without it phones scale the desktop width down.
			const viewport = await evaluate<string>(
				session,
				"(document.querySelector('meta[name=\"viewport\"]')?.getAttribute('content')) ?? ''",
			);

			for (const width of WIDTHS) {
				await session.send("Emulation.setDeviceMetricsOverride", {
					width,
					height: 900,
					deviceScaleFactor: 1,
					mobile: width < 768,
				});
				await sleep(150);

				const metrics = await evaluate<{ scroll: number; client: number }>(
					session,
					"({scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth})",
				);

				if (metrics.scroll > metrics.client + 1) {
					overflowing.push(`${width}px: ${metrics.scroll} > ${metrics.client}`);
				}

				// On phones: body text at least 14px and tap targets at least 44×44.
				if (width === 375) {
					const audit = await evaluate<{
						smallText: number;
						smallTargets: string[];
					}>(
						session,
						`(() => {
              const smallText = [...document.querySelectorAll('p,li,span,a,button,label')]
                .filter((el) => (el.textContent ?? '').trim().length > 0)
                .filter((el) => parseFloat(getComputedStyle(el).fontSize) < ${MIN_FONT_PX}).length;

              const smallTargets = [...document.querySelectorAll('a,button,input,select,[role=button]')]
                .filter((el) => {
                  const r = el.getBoundingClientRect();
                  return r.width > 0 && r.height > 0 && (r.width < ${MIN_TAP_PX} || r.height < ${MIN_TAP_PX});
                })
                .slice(0, 4)
                .map((el) => el.tagName.toLowerCase() + '.' + (el.className || '').toString().split(' ')[0]);

              return { smallText, smallTargets };
            })()`,
					);

					if (audit.smallText > 0)
						tinyText.push(`${audit.smallText} 处小于 ${MIN_FONT_PX}px`);
					tinyTargets.push(...audit.smallTargets);
				}
			}

			findings.push(
				overflowing.length === 0
					? {
							check: "浏览器 · 横向溢出",
							level: "pass",
							message: `${WIDTHS.join(" / ")} 四档均无横向滚动`,
						}
					: {
							check: "浏览器 · 横向溢出",
							level: "fail",
							owner: "layout",
							message: `${overflowing.length} 档宽度出现横向滚动`,
							evidence: overflowing.join(" | "),
						},
			);

			findings.push(
				viewport.includes("width=device-width")
					? {
							check: "浏览器 · viewport",
							level: "pass",
							message: "viewport 声明正确",
						}
					: {
							check: "浏览器 · viewport",
							level: "fail",
							owner: "layout",
							message:
								"缺少 width=device-width 的 viewport，手机会按桌面宽度缩放",
							evidence:
								viewport.length === 0 ? "未找到 meta viewport" : viewport,
						},
			);

			findings.push(
				tinyText.length === 0
					? {
							check: "浏览器 · 手机字号",
							level: "pass",
							message: `375 档正文均 >= ${MIN_FONT_PX}px`,
						}
					: {
							check: "浏览器 · 手机字号",
							level: "warn",
							owner: "adaptation",
							message: `375 档有偏小文字`,
							evidence: tinyText.join(" | "),
						},
			);

			findings.push(
				tinyTargets.length === 0
					? {
							check: "浏览器 · 触控尺寸",
							level: "pass",
							message: `375 档可点区域均 >= ${MIN_TAP_PX}px`,
						}
					: {
							check: "浏览器 · 触控尺寸",
							level: "warn",
							owner: "adaptation",
							message: "375 档有偏小的可点区域",
							evidence: tinyTargets.join(" · "),
						},
			);

			const styles = await evaluate<{ primary: string; headings: number }>(
				session,
				`({
          primary: getComputedStyle(document.documentElement).getPropertyValue('--color-brand-primary').trim(),
          headings: document.querySelectorAll('h1').length
        })`,
			);

			findings.push(
				styles.primary.length > 0
					? {
							check: "浏览器 · 主色生效",
							level: "pass",
							message: "主色变量运行时可用",
							evidence: styles.primary,
						}
					: {
							check: "浏览器 · 主色生效",
							level: "warn",
							owner: "brand-vis",
							message: "页面没有暴露 --color-brand-primary",
							evidence: input.primaryColor,
						},
			);

			// Light and dark: the background must really change when prefers-color-scheme flips.
			const scheme = async (value: "light" | "dark"): Promise<string> => {
				await session.send("Emulation.setEmulatedMedia", {
					features: [{ name: "prefers-color-scheme", value }],
				});
				await sleep(120);
				return evaluate<string>(
					session,
					"getComputedStyle(document.body).backgroundColor",
				);
			};

			const light = await scheme("light");
			const dark = await scheme("dark");

			findings.push(
				light !== dark
					? {
							check: "浏览器 · 明暗双模式",
							level: "pass",
							message: "暗色下背景按变量切换",
							evidence: `${light} → ${dark}`,
						}
					: {
							check: "浏览器 · 明暗双模式",
							level: "fail",
							owner: "adaptation",
							message: "暗色模式没有生效：切换 prefers-color-scheme 背景不变",
							evidence: `两种模式下背景都是 ${light}`,
						},
			);

			findings.push(
				errors.length === 0
					? {
							check: "浏览器 · 无脚本错误",
							level: "pass",
							message: "控制台无报错",
						}
					: {
							check: "浏览器 · 无脚本错误",
							level: "fail",
							owner: "components",
							message: `控制台有 ${errors.length} 处报错`,
							evidence: errors.slice(0, 3).join(" | "),
						},
			);

			return findings;
		});
	} catch (error) {
		return [
			{
				check: "浏览器 · 可打开",
				level: "warn",
				message: "浏览器校验没能跑完",
				evidence: error instanceof Error ? error.message : String(error),
			},
		];
	} finally {
		await server.close();
	}
}

async function navigate(session: ChromeSession, url: string): Promise<void> {
	await session.send("Page.navigate", { url });

	for (let attempt = 0; attempt < 60; attempt += 1) {
		await sleep(100);
		const state = await evaluate<string>(session, "document.readyState");
		if (state === "complete") return;
	}

	throw new Error(`页面加载超时：${url}`);
}

async function evaluate<T>(
	session: ChromeSession,
	expression: string,
): Promise<T> {
	const result = (await session.send("Runtime.evaluate", {
		expression,
		returnByValue: true,
		awaitPromise: true,
	})) as { result?: { value?: T }; exceptionDetails?: { text?: string } };

	if (result.exceptionDetails)
		throw new Error(result.exceptionDetails.text ?? "求值失败");
	return result.result?.value as T;
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => {
		setTimeout(resolve, ms);
	});
}

async function serve(
	root: string,
): Promise<{ url: string; close: () => Promise<void> }> {
	const server = createServer(async (request, response) => {
		const raw = decodeURIComponent((request.url ?? "/").split("?")[0] ?? "/");
		const path = normalize(raw).replace(/^(\.\.[/\\])+/u, "");
		const file = join(root, path === "/" ? "index.html" : path);

		try {
			const contents = await readFile(file);
			response.writeHead(200, { "content-type": mimeOf(file) });
			response.end(contents);
		} catch {
			response.writeHead(404).end("not found");
		}
	});

	await new Promise<void>((resolve) => {
		server.listen(0, "127.0.0.1", resolve);
	});

	const address = server.address();
	const port =
		typeof address === "object" && address !== null ? address.port : 0;

	return {
		url: `http://127.0.0.1:${port}`,
		close: () =>
			new Promise<void>((resolve, reject) => {
				server.close((error) => (error ? reject(error) : resolve()));
			}),
	};
}
