import { describe, expect, it } from "bun:test";
import {
	resolveUiKit,
	resolveUiKitFor,
	UI_KITS,
} from "../src/core/design/integrations/ui-kits.ts";
import { TARGETS } from "../src/core/design/target.ts";

describe("UI-kit adapter", () => {
	it("registered kits have unique ids", () => {
		expect(UI_KITS.map((kit) => kit.id)).toEqual([
			"react-base",
			"antd",
			"radix-lucide",
			"radix-phosphor",
			"shadcn",
			"shadcn-recharts",
			"element-plus",
			"vant",
			"arkui",
		]);
		expect(new Set(UI_KITS.map((kit) => kit.id)).size).toBe(UI_KITS.length);
	});

	it("targets point at real delivery targets", () => {
		const known = new Set<string>(TARGETS.map((target) => target.id));

		for (const kit of UI_KITS) {
			expect(kit.targets.length).toBeGreaterThan(0);
			for (const target of kit.targets) expect(known.has(target)).toBe(true);
		}

		expect(resolveUiKit("react-base")?.targets).toEqual(["react-vite"]);
		expect(resolveUiKit("antd")?.targets).toEqual(["react-vite"]);
		expect(resolveUiKit("element-plus")?.targets).toEqual(["vue-vite"]);
		expect(resolveUiKit("vant")?.targets).toEqual(["vue-vite"]);
		expect(resolveUiKit("arkui")?.targets).toEqual(["arkts"]);
	});

	it("declares dependencies only where needed", () => {
		expect(resolveUiKit("arkui")?.dependencies).toEqual({});
		expect(resolveUiKit("shadcn")?.dependencies).toEqual({});
		expect(resolveUiKit("shadcn-recharts")?.dependencies).toHaveProperty(
			"recharts",
		);
		expect(resolveUiKit("shadcn-recharts")?.files).toBe(
			resolveUiKit("shadcn")?.files,
		);

		expect(resolveUiKit("react-base")?.dependencies).toEqual({
			tailwindcss: "^4.3.5",
			"@tailwindcss/vite": "^4.3.5",
			"@base-ui/react": "^1.9.0",
		});
		expect(resolveUiKit("antd")?.dependencies).toEqual({
			antd: "^6.7.2",
			"@ant-design/icons": "^6.3.4",
		});
		expect(resolveUiKit("vant")?.dependencies).toEqual({ vant: "^4.10.2" });
	});

	it("declares guidance and bootstrap for kits that need entry injection", () => {
		for (const kit of UI_KITS) {
			expect(kit.guidance.length).toBeGreaterThanOrEqual(3);
			for (const line of kit.guidance) expect(line.length).toBeGreaterThan(0);
		}

		expect(resolveUiKit("arkui")?.bootstrap).toBeUndefined();
		expect(resolveUiKit("react-base")?.vite?.plugins).toContain(
			"tailwindcss()",
		);
		expect(resolveUiKit("antd")?.bootstrap).toContain("ConfigProvider");
		expect(resolveUiKit("element-plus")?.bootstrap).toContain("ElementPlus");
	});

	it("defaults React to Tailwind 4 + Base UI and keeps explicit kits", () => {
		expect(resolveUiKitFor("react-vite")).toMatchObject({ id: "react-base" });
		expect(resolveUiKitFor("react-vite", "antd")).toMatchObject({ id: "antd" });
		expect(resolveUiKitFor("static-html")).toBeUndefined();
		expect(resolveUiKitFor("vue-vite")).toBeUndefined();
		expect(() => resolveUiKitFor("react-vite", "vant")).toThrow();
		expect(() => resolveUiKitFor("vue-vite", "unknown")).toThrow();
	});

	it("an unknown kit returns undefined", () => {
		expect(resolveUiKit("不存在")).toBeUndefined();
		expect(resolveUiKit("")).toBeUndefined();
	});
});
