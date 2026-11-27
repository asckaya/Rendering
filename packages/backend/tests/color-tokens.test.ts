import { expect, it } from "vitest";
import { pageChecks } from "../src/workflows/page/checks";
import { initialPageState } from "../src/workflows/page/state";

it("accepts numbered CSS color tokens while still detecting literal component colors", async () => {
	const check = pageChecks({ designer: "dev", ux: "ux", ui: "ui" }).find(
		(item) => item.id === "token-source",
	);
	if (!check) throw new Error("Missing token check");
	const state = initialPageState();
	state.html =
		"<style>:root{--color-chart-1: #0b318f;--color-chart-2:#2e5cb8} .bar{color:var(--color-chart-1)}</style>";
	expect((await check.run(state))[0]?.level).toBe("pass");
	state.html += '<div style="color:#abcdef">literal</div>';
	expect((await check.run(state))[0]?.level).toBe("warn");
});
