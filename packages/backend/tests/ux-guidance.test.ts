import { expect, it } from "bun:test";
import { join } from "node:path";
import { uxGuidance } from "../src/core/design/ux-guidance.ts";
import { loadSkills } from "../src/core/skills/skill-registry.ts";
import { workspaceRoot } from "../src/workspace-root.ts";

it("uses different design questions for flight status and shopping", async () => {
	const [skill] = await loadSkills(
		join(workspaceRoot(), "config/skills/local/ui-ux-pro-max"),
	);
	if (!skill) throw new Error("missing bundled design skill");
	const signal = new AbortController().signal;
	const [flight, shop] = await Promise.all([
		uxGuidance(skill, "航班动态查询，显示延误和实际时间", signal),
		uxGuidance(skill, "商城商品浏览，加入购物袋修改数量", signal),
	]);
	expect(flight).toContain("status indicators not color alone");
	expect(shop).toContain("shopping cart quantity total price");
	expect(flight).not.toEqual(shop);
	expect(flight).toContain("design/ui.md");
	expect(shop).toContain("本页设计问题：商品浏览与购物袋");
});
