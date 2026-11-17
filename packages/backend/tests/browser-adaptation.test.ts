import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { resolveTheme } from "../src/core/design/design-tokens";
import { DEFAULT_DEVICES } from "../src/core/design/devices";
import { loadItSpec } from "../src/core/design/it-spec";
import { DEFAULT_TIERS, rampPixels } from "../src/core/design/type-scale";
import { runBrowserChecks } from "../src/core/infra/browser-checks";
import { workspaceRoot } from "../src/workspace-root";

/**
 * Real Chrome over CDP.
 *
 * The point is the parts a string check cannot see: overflow at a foldable width, a gradient that
 * only exists in computed style, a rotation that breaks the layout. Skipped when Chrome is absent.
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
  p { font-size: 1rem; }
</style></head>
<body><main class="hero"><h1>航班查询</h1><p>正文</p>
<button class="tiny">x</button><div class="wide"></div></main></body></html>`;

const dirs: string[] = [];

afterAll(async () => {
	await Promise.all(
		dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
	);
});

describe("browser adaptation checks", () => {
	it("reports overflow, touch targets, foldable and rotation on a real page", async () => {
		const dir = await mkdtemp(join(tmpdir(), "rendering-browser-"));
		dirs.push(dir);
		await writeFile(join(dir, "index.html"), PAGE);

		const itSpec = await loadItSpec(join(workspaceRoot(), "config/standards"));
		const findings = await runBrowserChecks({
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
		// Chrome may be missing on CI runners; then the whole pass degrades to one honest warning.
		if (byCheck("浏览器 · 可打开").length > 0) {
			expect(byCheck("浏览器 · 可打开")[0]?.message).toContain("没能跑完");
			return;
		}

		expect(byCheck("浏览器 · 横向溢出")[0]?.level).toBe("fail");
		expect(byCheck("浏览器 · 触控尺寸")[0]?.level).toBe("warn");
		expect(byCheck("浏览器 · 横竖屏")[0]?.level).toBe("fail");
		expect(byCheck("浏览器 · 折叠屏")[0]?.message).toContain("折叠屏");
		// The gradient only exists in computed style, which is why the check runs in the browser.
		expect(byCheck("IT · 渐变背景")[0]?.level).toBe("warn");
		expect(byCheck("IT · 渐变背景")[0]?.evidence).toContain("VIS");
		expect(byCheck("浏览器 · 明暗双模式")[0]?.level).toBe("pass");
	});
});
