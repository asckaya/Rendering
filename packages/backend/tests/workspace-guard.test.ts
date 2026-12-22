import { describe, expect, it } from "bun:test";
import { hostWideSearch } from "../src/core/agents/workspace-search.ts";

describe("host-wide discovery guard", () => {
	it.each([
		"pwd; find / -maxdepth 8 -path '*01a695c2*' -name brief.md 2>/dev/null | head",
		"find -L '/' -name brief.md",
		"/usr/bin/find /mnt/ -name brief.md",
		"rg --files /home",
		"grep -R budget /data1",
		"find /home/.. -name brief.md",
	])("rejects accidental host scans: %s", (command) => {
		expect(hostWideSearch(command)).toBe(true);
	});
	it.each([
		"find . -name brief.md",
		"rg --files /home/xplough/UXagent/Rendering/config",
		"find /tmp/task-assets -name '*.png'",
		"grep brand /etc/os-release",
		"bun run build",
		"ls /",
	])("allows scoped work: %s", (command) => {
		expect(hostWideSearch(command)).toBe(false);
	});
});
