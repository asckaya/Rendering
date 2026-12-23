import { afterAll, describe, expect, it } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveTheme } from "../src/core/design/design-tokens.ts";
import { DEFAULT_DEVICES } from "../src/core/design/devices.ts";
import type { ItSpec } from "../src/core/design/it-spec.ts";
import { DEFAULT_TIERS, rampPixels } from "../src/core/design/type-scale.ts";
import { runBrowserChecks } from "../src/core/infra/browser-checks.ts";
import { closeBrowsers } from "../src/core/infra/cdp.ts";

/**
 * Real Chrome over CDP, covering what a string check cannot see: overflow at a foldable width,
 * a gradient that exists only in computed style, a rotation that breaks the layout. Skipped when
 * Chrome is absent.
 */
const PAGE = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  :root { --color-brand-primary: #0b318f; --color-ink: #10233f; }
  body { margin: 0; font-family: system-ui; color: var(--color-ink); background: #fff; }
  @media (prefers-color-scheme: dark) { body { background: #101318; } }
  .hero { padding: 24px; background-image: linear-gradient(#fff, #eee); }
  .wide { width: 1200px; height: 40px; background: #eee; }
  .tiny { width: 20px; height: 20px; }
  h1 { font-size: 2rem; }
  .sr-only { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0,0,0,0); }
  .real-clipped { height:8px; overflow:hidden; }
  .broken-state { display: flex; }
  .unreachable-chart { width: 120px; overflow-x: auto; }
  .unreachable-chart span { display: block; width: 400px; }
  p { font-size: 1rem; }
</style></head>
<body><nav><a href="#alternate">另一个视图</a></nav><section id="alternate" hidden><div id="fake-error" class="broken-state" hidden>不应显示的错误</div><div class="unreachable-chart"><span>横向图表</span></div></section><script>addEventListener("hashchange",()=>{document.getElementById("alternate").hidden=location.hash!=="#alternate"})</script><main class="hero"><h1>航班查询</h1><p>正文</p>
<table><caption class="sr-only">供屏幕阅读器读取的表格说明</caption><tr><td>预算</td></tr></table><p class="real-clipped">应当报告的真实裁切文字</p><button class="tiny">x</button><div class="wide"></div></main></body></html>`;

const dirs: string[] = [];

afterAll(async () => {
	// The pool keeps one browser alive for the whole process; the test run owns this one.
	await closeBrowsers();
	await Promise.all(
		dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
	);
});

describe("browser adaptation checks", () => {
	it("reports overflow, touch targets, foldable and rotation on a real page", async () => {
		const dir = await mkdtemp(join(tmpdir(), "rendering-browser-"));
		dirs.push(dir);
		await writeFile(join(dir, "index.html"), PAGE);

		// The gradient detector is generic; the real brand pack does not prohibit all gradients.
		const itSpec: ItSpec = {
			id: "browser-test",
			title: "浏览器检查测试规则",
			version: 1,
			source: "测试专用，不代表东航品牌规范",
			rules: [
				{
					id: "test-no-gradient",
					title: "测试渐变检测",
					kind: "no-gradient",
					level: "warn",
					provenance: {
						basis: "测试规则：此用例禁止渐变",
						status: "confirmed",
					},
				},
			],
		};
		const findings = await runBrowserChecks({
			screenshotDir: join(dir, "screenshots"),
			root: dir,
			entry: "index.html",
			primaryColor: "#0b318f",
			devices: DEFAULT_DEVICES,
			tokens: resolveTheme("brand-blue").tokens,
			ramp: rampPixels(DEFAULT_TIERS.md),
			itSpec,
		});

		const byCheck = (name: string) =>
			findings.filter((item) => item.check === name);
		// An explicitly configured browser must actually run, not silently take the unavailable path.
		if (process.env.PUPPETEER_EXECUTABLE_PATH)
			expect(byCheck("浏览器 · 可打开")).toHaveLength(0);
		// Chrome may be missing on CI runners; then the whole pass degrades to one honest warning.
		if (byCheck("浏览器 · 可打开").length > 0) {
			expect(byCheck("浏览器 · 可打开")[0]?.message).toContain("没能跑完");
			return;
		}

		for (const view of ["desktop", "mobile"]) {
			const image = await readFile(join(dir, "screenshots", `${view}.png`));
			expect([...image.subarray(0, 8)]).toEqual([
				137, 80, 78, 71, 13, 10, 26, 10,
			]);
		}

		expect(byCheck("浏览器 · 隐藏状态")[0]?.level).toBe("fail");
		expect(byCheck("浏览器 · 隐藏状态")[0]?.evidence).toContain("fake-error");
		expect(byCheck("浏览器 · 滚动区域键盘可达")[0]?.level).toBe("warn");
		expect(byCheck("浏览器 · 文字裁切")[0]?.evidence).toContain("real-clipped");
		expect(byCheck("浏览器 · 文字裁切")[0]?.evidence).not.toContain("sr-only");
		expect(byCheck("浏览器 · 横向溢出")[0]?.level).toBe("fail");
		expect(byCheck("浏览器 · 触控尺寸")[0]?.level).toBe("warn");
		expect(byCheck("浏览器 · 横竖屏")[0]?.level).toBe("fail");
		expect(byCheck("浏览器 · 折叠屏")[0]?.message).toContain("折叠屏");
		// The gradient only exists in computed style, which is why the check runs in the browser.
		expect(byCheck("IT · 渐变背景")[0]?.level).toBe("warn");
		expect(byCheck("IT · 渐变背景")[0]?.evidence).toContain("测试规则");
		expect(byCheck("浏览器 · 明暗双模式")[0]?.level).toBe("pass");
	});

	it("accepts a pinned light appearance when the system preference flips", async () => {
		const dir = await mkdtemp(join(tmpdir(), "rendering-theme-"));
		dirs.push(dir);
		const locked = PAGE.replace(
			"@media (prefers-color-scheme: dark) { body { background: #101318; } }",
			'@media (prefers-color-scheme: dark) { html:not([data-theme="light"]) body { background: #101318; } }',
		).replace('<html lang="zh-CN">', '<html lang="zh-CN" data-theme="light">');
		await writeFile(join(dir, "index.html"), locked);
		const findings = await runBrowserChecks({
			root: dir,
			entry: "index.html",
			primaryColor: "#0b318f",
			devices: DEFAULT_DEVICES,
			tokens: resolveTheme("brand-blue").tokens,
			ramp: rampPixels(DEFAULT_TIERS.md),
			themeMode: "light",
		});
		if (findings.some((item) => item.check === "浏览器 · 可打开")) return;
		const mode = findings.find((item) => item.check === "浏览器 · 明暗双模式");
		expect(mode).toMatchObject({ level: "pass" });
		expect(mode?.message).toContain("浅色");
	});
});
