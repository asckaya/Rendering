import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { basename, dirname, join, normalize } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { mimeOf } from "../../utils/mime.ts";
import type { Tokens } from "../design/design-tokens.ts";
import {
	type DeviceProfile,
	orientationOf,
	rotated,
} from "../design/devices.ts";
import {
	basisOf,
	effectiveLevel,
	type ItRule,
	type ItSpec,
	rulesOfKind,
} from "../design/it-spec.ts";
import type { TypeStepName } from "../design/type-scale.ts";
import type { Finding } from "../run/checks.ts";
import { type ChromeSession, withChrome } from "./cdp.ts";

/**
 * What a page must survive, in behaviour rather than in breakpoint numbers.
 *
 * Device sizes come from the device matrix; the checks assert invariants (no sideways scroll, no
 * clipped text, reachable targets, reflow after rotation) instead of demanding a particular set of
 * `@media` rules. A fluid, container-driven layout and a breakpoint layout both pass if the result
 * holds on every profile.
 */
const WCAG_TARGET = 24;
const WCAG_TARGET_TOUCH = 44;

export interface BrowserCheckInput {
	readonly browserExecutable?: string;
	/** Static asset root (usually the project directory). */
	readonly root: string;
	readonly screenshotDir?: string;
	/** Entry relative to root, e.g. `dist/index.html`. */
	readonly entry: string;
	/** Expected primary colour, used to verify it really reached the screen. */
	readonly primaryColor: string;
	readonly devices: readonly DeviceProfile[];
	/** Token values a page may use; checks compare against these, not against a hard-coded list. */
	readonly tokens: Tokens;
	/** Resolved type ramp in pixels, for the "sizes come from the tier" rule. */
	readonly ramp: Readonly<Record<TypeStepName, number>>;
	readonly itSpec?: ItSpec | undefined;
}

interface ProfileAudit {
	readonly profile: DeviceProfile;
	readonly scrollWidth: number;
	readonly clientWidth: number;
	readonly clipped: readonly string[];
	readonly smallTargets: readonly string[];
	readonly minTarget: number;
	/** Segment media queries as the page sees them at this profile. */
	readonly segments: readonly string[];
}

export async function runBrowserChecks(
	input: BrowserCheckInput,
): Promise<readonly Finding[]> {
	// Vite writes absolute asset URLs (`/assets/...`). Serving the project root while opening
	// `dist/index.html` would fetch them from the wrong directory and silently render an empty shell.
	// The entry's directory is the document root; the entry keeps its file name.
	const entry = normalize(input.entry);
	const entryDir = dirname(entry);
	const server = await serve(
		entryDir === "." ? input.root : join(input.root, entryDir),
	);

	try {
		return await withChrome(async (session) => {
			const url = `${server.url}/${basename(entry)}`;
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

			const findings: Finding[] = [...(await auditViewStates(session))];
			await navigate(session, url);

			// Framework targets build a bundle, so the static HTML check cannot see the rendered copy.
			// Measure what the browser actually shows; a mounted shell with no content is not a page.
			const visibleText = await evaluate<number>(
				session,
				"document.body.innerText.replace(/\\s+/g, ' ').trim().length",
			);
			findings.push(
				visibleText >= 200
					? {
							check: "浏览器 · 可见内容",
							level: "pass",
							message: `可见文本 ${visibleText} 字`,
						}
					: {
							check: "浏览器 · 可见内容",
							level: "fail",
							message: "浏览器里没有可读内容，页面可能没有挂载或只有骨架",
							evidence: `可见文本 ${visibleText} 字`,
						},
			);
			const audits: ProfileAudit[] = [];
			const captured = new Set<string>();
			const rotations: string[] = [];
			const rotationFailures: string[] = [];

			for (const profile of input.devices) {
				const audit = await auditProfile(session, profile);
				audits.push(audit);
				const label =
					profile.kind === "desktop"
						? "desktop"
						: profile.kind === "phone" && profile.height > profile.width
							? "mobile"
							: undefined;
				if (input.screenshotDir && label && !captured.has(label)) {
					await mkdir(input.screenshotDir, { recursive: true });
					await session.send("Runtime.evaluate", {
						expression: "document.fonts.ready",
						awaitPromise: true,
					});
					const screenshot = await session.send<{ data: string }>(
						"Page.captureScreenshot",
						{ format: "png", captureBeyondViewport: false },
					);
					if (typeof screenshot.data !== "string")
						throw new Error("浏览器未返回截图");
					await writeFile(
						join(input.screenshotDir, `${label}.png`),
						Buffer.from(screenshot.data, "base64"),
					);
					captured.add(label);
				}

				// Rotation is a real device event, so test it as one: same device, swapped axes.
				// Only the sideways scroll is asserted, so the rotated pass reads two numbers instead
				// of repeating the full clipped-text and tap-target sweep.
				if (profile.kind !== "desktop") {
					const flipped = rotated(profile);
					const rotatedAudit = await auditOverflow(session, flipped);
					const label = `${profile.width}×${profile.height} → ${flipped.width}×${flipped.height}`;
					if (rotatedAudit.scrollWidth > rotatedAudit.clientWidth + 1)
						rotationFailures.push(
							`${label}：${rotatedAudit.scrollWidth} > ${rotatedAudit.clientWidth}`,
						);
					else rotations.push(`${label} 无横向滚动`);
				}
				await clearEmulation(session);
			}

			// Token, gradient and type audits read one viewport only: repeating them per device adds noise.
			await applyProfile(session, input.devices[0] ?? DEFAULT_AUDIT_PROFILE);
			const styles = await auditStyles(session);
			await clearEmulation(session);

			const viewport = await evaluate<string>(
				session,
				"(document.querySelector('meta[name=\"viewport\"]')?.getAttribute('content')) ?? ''",
			);

			const overflowing = audits
				.filter((audit) => audit.scrollWidth > audit.clientWidth + 1)
				.map(
					(audit) =>
						`${audit.profile.title}：${audit.scrollWidth} > ${audit.clientWidth}`,
				);
			findings.push(
				overflowing.length === 0
					? {
							check: "浏览器 · 横向溢出",
							level: "pass",
							message: `${audits.length} 个设备档均无横向滚动`,
							evidence: audits.map((audit) => audit.profile.title).join(" · "),
						}
					: {
							check: "浏览器 · 横向溢出",
							level: "fail",
							owner: "layout",
							message: `${overflowing.length} 个设备档出现横向滚动`,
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

			const clipped = audits.flatMap((audit) =>
				audit.clipped.map((name) => `${audit.profile.title} · ${name}`),
			);
			findings.push(
				clipped.length === 0
					? {
							check: "浏览器 · 文字裁切",
							level: "pass",
							message: "没有元素把文字裁掉",
						}
					: {
							check: "浏览器 · 文字裁切",
							level: "warn",
							owner: "layout",
							message: `${clipped.length} 处文字被容器裁切`,
							evidence: [...new Set(clipped)].slice(0, 5).join(" | "),
						},
			);

			const small = audits.flatMap((audit) =>
				audit.smallTargets.map(
					(name) => `${audit.profile.title}（≥${audit.minTarget}px）· ${name}`,
				),
			);
			findings.push(
				small.length === 0
					? {
							check: "浏览器 · 触控尺寸",
							level: "pass",
							message: "可点区域达到 WCAG 2.5.8 / 2.5.5 下限",
						}
					: {
							check: "浏览器 · 触控尺寸",
							level: "warn",
							owner: "adaptation",
							message: "有偏小的可点区域",
							evidence: [...new Set(small)].slice(0, 5).join(" · "),
						},
			);

			findings.push(
				rotationFailures.length === 0
					? {
							check: "浏览器 · 横竖屏",
							level: "pass",
							message: "横竖屏切换后布局仍成立",
							evidence: rotations.slice(0, 4).join(" | "),
						}
					: {
							check: "浏览器 · 横竖屏",
							level: "fail",
							owner: "adaptation",
							message: "旋转后出现横向滚动",
							evidence: rotationFailures.join(" | "),
						},
			);

			const foldables = audits.filter(
				(audit) => audit.profile.displayFeature !== undefined,
			);
			if (foldables.length > 0) {
				findings.push({
					check: "浏览器 · 折叠屏",
					level: "pass",
					message: `${foldables.length} 个折叠屏档位可正常浏览`,
					evidence: [
						...foldables.map((audit) => audit.profile.title),
						segmentsOf(foldables[0]),
					].join(" · "),
				});
			}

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
							owner: "brand",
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
			await session.send("Emulation.setEmulatedMedia", { features: [] });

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

			findings.push(...itFindings({ input, styles }));

			const axeRule = rulesOfKind(input.itSpec, "axe")[0];
			if (axeRule !== undefined)
				findings.push(...(await axeFindings(session, axeRule)));

			return findings;
		}, input.browserExecutable);
	} catch (error) {
		return [
			{
				check: "浏览器 · 可打开",
				requiresHuman: true,
				level: "warn",
				message: "浏览器校验没能跑完",
				evidence: error instanceof Error ? error.message : String(error),
			},
		];
	} finally {
		await server.close();
	}
}

/** Visit same-document navigation in an isolated browser; static markup checks cannot see state collisions. */
async function auditViewStates(session: ChromeSession): Promise<Finding[]> {
	const routes = await evaluate<string[]>(
		session,
		`Array.from(new Set([location.href, ...Array.from(document.querySelectorAll('nav a[href]')).map(a => new URL(a.getAttribute('href'), location.href)).filter(u => u.origin === location.origin && u.pathname === location.pathname && u.search === location.search && u.hash).map(u => u.href)]))`,
	);
	const hidden: string[] = [];
	const unreachable: string[] = [];
	let missingFonts = false;
	for (const route of routes) {
		await session.send("Page.navigate", { url: route });
		await evaluate(
			session,
			"new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
		);
		const audit = await evaluate<{
			hidden: string[];
			unreachable: string[];
			missingFonts: boolean;
		}>(
			session,
			`(() => {
			const visible = e => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
			const name = e => e.id || e.getAttribute('data-ui-id') || e.tagName.toLowerCase();
			return {
				hidden: Array.from(document.querySelectorAll('[hidden]')).filter(e => e.getAttribute('hidden') !== 'until-found' && visible(e)).map(name),
				unreachable: Array.from(document.querySelectorAll('body *')).filter(e => visible(e) && e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 2 && ['auto','scroll'].includes(getComputedStyle(e).overflowX) && e.tabIndex < 0 && !e.querySelector('a[href],button,input,select,textarea,[tabindex="0"]')).map(name),
				missingFonts: /Noto Sans SC/.test(getComputedStyle(document.body).fontFamily) && document.fonts.size === 0,
			};
		})()`,
		);
		hidden.push(
			...audit.hidden.map(
				(name) => `${new URL(route).hash || "首页"}: ${name}`,
			),
		);
		unreachable.push(
			...audit.unreachable.map(
				(name) => `${new URL(route).hash || "首页"}: ${name}`,
			),
		);
		missingFonts ||= audit.missingFonts;
	}
	return [
		{
			check: "浏览器 · 隐藏状态",
			level: hidden.length ? "fail" : "pass",
			owner: "components",
			message: hidden.length
				? "标记为隐藏的状态仍显示，可能同时出现错误、加载与成功结果"
				: "导航视图中的隐藏状态均未显示",
			...(hidden.length ? { evidence: hidden.slice(0, 12).join(" · ") } : {}),
		},
		{
			check: "浏览器 · 滚动区域键盘可达",
			level: unreachable.length ? "warn" : "pass",
			owner: "adaptation",
			message: unreachable.length
				? "有横向滚动区域无法通过键盘聚焦"
				: "当前内容中的横向滚动区域可用键盘访问",
			...(unreachable.length
				? { evidence: unreachable.slice(0, 8).join(" · ") }
				: {}),
		},
		...(missingFonts
			? [
					{
						check: "浏览器 · 字体资源",
						level: "warn" as const,
						owner: "components",
						message:
							"指定了 Noto Sans SC，但未加载字体文件，跨设备表现仍依赖系统字体",
					},
				]
			: []),
	];
}

/** What the foldable profile reports, said honestly when the browser exposes nothing. */
function segmentsOf(audit: ProfileAudit | undefined): string {
	const segments = audit?.segments ?? [];
	return segments.length === 0
		? "分段媒体查询未生效（浏览器未暴露分段信息）"
		: `分段媒体查询：${segments.join(" / ")}`;
}

const DEFAULT_AUDIT_PROFILE: DeviceProfile = {
	id: "desktop-1440",
	title: "桌面 1440×900",
	kind: "desktop",
	width: 1440,
	height: 900,
	mobile: false,
	pointer: "fine",
	source: "内置默认",
};

interface StyleAudit {
	readonly primary: string;
	readonly sizes: Readonly<Record<string, number>>;
	readonly radii: readonly (readonly [string, number])[];
	readonly gradients: readonly string[];
	readonly glass: readonly string[];
}

/**
 * The rotation pass only asks whether the swapped layout still fits. Reading two numbers keeps
 * the per-element style sweep for the orientation that is actually reported.
 */
async function auditOverflow(
	session: ChromeSession,
	profile: DeviceProfile,
): Promise<{ readonly scrollWidth: number; readonly clientWidth: number }> {
	await applyProfile(session, profile);
	return evaluate<{
		readonly scrollWidth: number;
		readonly clientWidth: number;
	}>(
		session,
		`(() => {
      const root = document.documentElement;
      return { scrollWidth: root.scrollWidth, clientWidth: root.clientWidth };
    })()`,
	);
}

async function auditProfile(
	session: ChromeSession,
	profile: DeviceProfile,
): Promise<ProfileAudit> {
	await applyProfile(session, profile);
	const minTarget =
		profile.pointer === "coarse" ? WCAG_TARGET_TOUCH : WCAG_TARGET;
	const audit = await evaluate<{
		scrollWidth: number;
		clientWidth: number;
		clipped: string[];
		smallTargets: string[];
		segments: string[];
	}>(session, auditExpression(minTarget));

	return { profile, minTarget, ...audit };
}

/**
 * Emulate posture, hinge and orientation through CDP, not by resizing a window:
 * only the protocol form feeds the Viewport Segments API and `device-posture`.
 */
async function applyProfile(
	session: ChromeSession,
	profile: DeviceProfile,
): Promise<void> {
	// Verified against Chromium 157: only the metrics payload feeds the Viewport Segments API.
	// `Emulation.setDisplayFeaturesOverride` alone leaves `(horizontal-viewport-segments: 2)` false,
	// so the hinge and posture travel with the metrics override even though the protocol marks them
	// deprecated.
	await session.send("Emulation.setDeviceMetricsOverride", {
		width: profile.width,
		height: profile.height,
		deviceScaleFactor: 1,
		mobile: profile.mobile,
		screenOrientation: {
			type:
				orientationOf(profile) === "portrait"
					? "portraitPrimary"
					: "landscapePrimary",
			angle: orientationOf(profile) === "portrait" ? 0 : 90,
		},
		...(profile.displayFeature === undefined
			? {}
			: {
					displayFeature: {
						orientation: profile.displayFeature.orientation,
						offset: profile.displayFeature.offset,
						maskLength: profile.displayFeature.maskLength,
					},
				}),
		devicePosture: { type: profile.posture ?? "continuous" },
	});
	await session.send("Emulation.setTouchEmulationEnabled", {
		enabled: profile.pointer === "coarse",
		maxTouchPoints: profile.pointer === "coarse" ? 5 : 1,
	});
	await settleViewport(session);
}

/**
 * Give the renderer the two frames it needs to lay the new viewport out. The metric override is
 * acknowledged by the compositor, so a frame budget replaces the blind 160 ms sleep; the deadline
 * only exists so a wedged renderer cannot hang the check.
 */
async function settleViewport(session: ChromeSession): Promise<void> {
	await evaluate<boolean>(
		session,
		`new Promise((done) => {
      const deadline = performance.now() + 1000;
      let frames = 0;
      const tick = () => {
        if (++frames >= 2) return done(true);
        if (performance.now() > deadline) return done(false);
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    })`,
	);
}

async function clearEmulation(session: ChromeSession): Promise<void> {
	await session.send("Emulation.clearDeviceMetricsOverride");
	await session.send("Emulation.setTouchEmulationEnabled", { enabled: false });
}

function auditExpression(minTarget: number): string {
	return `(() => {
    const root = document.documentElement;
    const all = [...document.querySelectorAll('body *')].slice(0, 4000);
    const clipped = [];
    for (const el of all) {
      const style = getComputedStyle(el);
      const hidesOverflow = style.overflow === 'hidden' || style.overflow === 'clip' || style.overflowY === 'hidden' || style.overflowY === 'clip';
      if (!hidesOverflow) continue;
      const rect = el.getBoundingClientRect();
      const intentionallyHidden = ['absolute','fixed'].includes(style.position) && rect.width <= 1 && rect.height <= 1 && (style.clip !== 'auto' || style.clipPath !== 'none');
      if (intentionallyHidden) continue;
      if (el.clientHeight === 0) continue;
      if ((el.textContent ?? '').trim().length === 0) continue;
      if (el.scrollHeight > el.clientHeight + 2)
        clipped.push(el.tagName.toLowerCase() + (el.className ? '.' + String(el.className).split(' ')[0] : ''));
    }
    const smallTargets = [];
    for (const el of all) {
      if (!el.matches('a,button,input,select,textarea,[role=button],[role=link]')) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      if (rect.width < ${minTarget} || rect.height < ${minTarget})
        smallTargets.push(el.tagName.toLowerCase() + (el.id ? '#' + el.id : el.className ? '.' + String(el.className).split(' ')[0] : '') + '「' + ((el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 30)) + '」');
    }
    const segments = [];
    if (matchMedia('(horizontal-viewport-segments: 2)').matches) segments.push('横向 2 段');
    if (matchMedia('(vertical-viewport-segments: 2)').matches) segments.push('纵向 2 段');
    return {
      scrollWidth: root.scrollWidth,
      clientWidth: root.clientWidth,
      clipped: [...new Set(clipped)].slice(0, 4),
      smallTargets: [...new Set(smallTargets)].slice(0, 4),
      segments,
    };
  })()`;
}

/**
 * Values a page is allowed to use, read from the resolved tokens at run time.
 * Comparing against tokens (rather than a literal list) is what keeps the standard editable.
 */
async function auditStyles(session: ChromeSession): Promise<StyleAudit> {
	return evaluate<StyleAudit>(
		session,
		`(() => {
      const all = [...document.querySelectorAll('body *')].slice(0, 4000);
      const sizes = new Map();
      const radii = new Map();
      const gradients = new Set();
      const glass = new Set();
      const textSelector = 'p,li,span,a,button,label,h1,h2,h3,h4,h5,h6,td,th,dt,dd,blockquote,figcaption,cite,small,strong,em';
      const name = (el) => el.tagName.toLowerCase() + (el.className ? '.' + String(el.className).split(' ')[0] : '');
      for (const el of all) {
        const style = getComputedStyle(el);
        if (el.matches(textSelector) && (el.textContent ?? '').trim().length > 0 && el.children.length === 0) {
          const size = Math.round(parseFloat(style.fontSize) * 100) / 100;
          if (Number.isFinite(size)) sizes.set(size, (sizes.get(size) ?? 0) + 1);
        }
        const radius = style.borderTopLeftRadius;
        if (radius && radius !== '0px') radii.set(radius, (radii.get(radius) ?? 0) + 1);
        if ((style.backgroundImage ?? '').includes('gradient')) gradients.add(name(el));
        const blur = style.backdropFilter ?? style.webkitBackdropFilter ?? 'none';
        if (blur !== 'none') glass.add(name(el));
      }
      return {
        primary: getComputedStyle(document.documentElement).getPropertyValue('--color-brand-primary').trim(),
        sizes: Object.fromEntries(sizes),
        radii: [...radii.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10),
        gradients: [...gradients].slice(0, 5),
        glass: [...glass].slice(0, 5),
      };
    })()`,
	);
}

function itFindings(deps: {
	input: BrowserCheckInput;
	styles: StyleAudit;
}): readonly Finding[] {
	const { input, styles } = deps;
	const spec = input.itSpec;
	if (spec === undefined) return [];

	const findings: Finding[] = [];

	const typeRule = rulesOfKind(spec, "type-ramp")[0];
	if (typeRule !== undefined) {
		const allowed = new Set(
			Object.values(input.ramp).map((value) => round1(value)),
		);
		const ramp = Object.values(input.ramp);
		const sizes = Object.entries(styles.sizes).map(([size, count]) => ({
			px: Number(size),
			count,
		}));
		const offRamp = sizes.filter(
			(entry) =>
				![...allowed].some((value) => Math.abs(value - entry.px) <= 0.75),
		);
		const belowFloor = Math.min(...ramp) * 0.95;
		const tooSmall = sizes.filter((entry) => entry.px < belowFloor);
		const extra = (typeRule.extraSteps ?? 2) + ramp.length;
		const level = effectiveLevel(typeRule);

		if (tooSmall.length > 0)
			findings.push({
				check: "IT · 字阶",
				level,
				owner: "brand",
				message: `${tooSmall.length} 种字号小于档位最小值 ${round1(Math.min(...ramp))}px`,
				evidence: `${tooSmall
					.map((entry) => `${entry.px}px×${entry.count}`)
					.join(" · ")}；依据 ${basisOf(typeRule)}`,
			});
		else if (sizes.length > extra)
			findings.push({
				check: "IT · 字阶",
				level,
				owner: "brand",
				message: `一页用了 ${sizes.length} 种字号，超出档位 ${ramp.length} 级 + ${typeRule.extraSteps ?? 2} 级余量`,
				evidence: `${offRamp
					.map((entry) => `${entry.px}px×${entry.count}`)
					.slice(0, 4)
					.join(" · ")}；依据 ${basisOf(typeRule)}`,
			});
		else
			findings.push({
				check: "IT · 字阶",
				level: "pass",
				message: `${sizes.length} 种字号落在当前字体档位内`,
				evidence: Object.keys(styles.sizes).join(" / "),
			});
	}

	const radiusRule = rulesOfKind(spec, "radius-set")[0];
	if (radiusRule !== undefined) {
		const allowed = new Set(
			Object.values(input.tokens.radius).map((value) =>
				round1(Number.parseFloat(value)),
			),
		);
		allowed.add(0);
		allowed.add(50);
		const off = styles.radii.filter(([value]) => {
			const px = Number.parseFloat(value);
			return ![...allowed].some((item) => Math.abs(item - px) <= 0.5);
		});
		const level = effectiveLevel(radiusRule);
		findings.push(
			off.length === 0
				? {
						check: "IT · 圆角",
						level: "pass",
						message: "圆角取值都来自令牌",
						evidence: styles.radii.map(([value]) => value).join(" / "),
					}
				: {
						check: "IT · 圆角",
						level,
						owner: "brand",
						message: `${off.length} 种圆角不在令牌里`,
						evidence: `${off
							.map(([value, count]) => `${value}×${count}`)
							.join(" · ")}；依据 ${basisOf(radiusRule)}`,
					},
		);
	}

	const gradientRule = rulesOfKind(spec, "no-gradient")[0];
	if (gradientRule !== undefined) {
		findings.push(
			styles.gradients.length === 0
				? {
						check: "IT · 渐变背景",
						level: "pass",
						message: "没有使用渐变背景",
					}
				: {
						check: "IT · 渐变背景",
						level: effectiveLevel(gradientRule),
						owner: "brand",
						message: `${styles.gradients.length} 个元素用了渐变背景`,
						evidence: `${styles.gradients.join(" · ")}；依据 ${basisOf(gradientRule)}`,
					},
		);
	}

	const glassRule = rulesOfKind(spec, "no-backdrop-filter")[0];
	if (glassRule !== undefined) {
		findings.push(
			styles.glass.length === 0
				? {
						check: "IT · 玻璃拟态",
						level: "pass",
						message: "没有使用背景模糊",
					}
				: {
						check: "IT · 玻璃拟态",
						level: effectiveLevel(glassRule),
						owner: "brand",
						message: `${styles.glass.length} 个元素用了 backdrop-filter`,
						evidence: `${styles.glass.join(" · ")}；依据 ${basisOf(glassRule)}`,
					},
		);
	}

	return findings;
}

/**
 * Accessibility comes from axe-core, not from a hand-written contrast approximation:
 * one injected, actively maintained engine with WCAG-tagged rules.
 */
async function axeFindings(
	session: ChromeSession,
	rule: ItRule,
): Promise<readonly Finding[]> {
	const source = axeSource();
	if (source === undefined)
		return [
			{
				check: "浏览器 · 无障碍",
				level: "warn",
				message: "axe-core 没有加载成功，无障碍检查未执行",
				evidence: "检查依赖 axe-core；缺失时不假装通过",
			},
		];

	const tags = JSON.stringify(rule.tags ?? ["wcag2a", "wcag2aa"]);
	const expression = `(async () => {
    ${source}
    const results = await axe.run(document, { runOnly: { type: 'tag', values: ${tags} } });
    return results.violations.map((item) => ({
      id: item.id,
      impact: item.impact,
      help: item.help,
      nodes: item.nodes.slice(0, 2).map((node) => (node.target ?? []).join(' ')),
    }));
  })()`;

	try {
		const violations = await evaluate<
			readonly {
				readonly id: string;
				readonly impact: string | null;
				readonly help: string;
				readonly nodes: readonly string[];
			}[]
		>(session, expression);

		if (violations.length === 0)
			return [
				{
					check: "浏览器 · 无障碍",
					level: "pass",
					message: "axe-core 未发现违规",
					evidence: `规则标签：${rule.tags?.join(" / ") ?? "wcag2a / wcag2aa"}`,
				},
			];

		const level = effectiveLevel(rule);
		return [
			{
				check: "浏览器 · 无障碍",
				level,
				owner: "components",
				message: `axe-core 报出 ${violations.length} 类问题`,
				evidence: violations
					.slice(0, 4)
					.map(
						(item) =>
							`${item.id}（${item.impact ?? "n/a"}）：${item.nodes.join(", ")}`,
					)
					.join(" | "),
			},
		];
	} catch (error) {
		return [
			{
				check: "浏览器 · 无障碍",
				level: "warn",
				message: "axe-core 执行失败，无障碍检查未完成",
				evidence: error instanceof Error ? error.message : String(error),
			},
		];
	}
}

function axeSource(): string | undefined {
	try {
		const require = createRequire(import.meta.url);
		const axe = require("axe-core") as { source?: unknown };
		return typeof axe.source === "string" ? axe.source : undefined;
	} catch {
		return undefined;
	}
}

function round1(value: number): number {
	return Math.round(value * 10) / 10;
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
