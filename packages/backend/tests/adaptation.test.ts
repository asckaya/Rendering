import { afterEach, describe, expect, it } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	DEFAULT_DEVICES,
	loadDeviceProfiles,
	orientationOf,
	rotated,
	selectProfiles,
} from "../src/core/design/devices.ts";
import {
	basisOf,
	effectiveLevel,
	loadItSpec,
} from "../src/core/design/it-spec.ts";
import {
	DEFAULT_TIERS,
	loadTypeTiers,
	rampPixels,
	typeTokens,
} from "../src/core/design/type-scale.ts";
import { workspaceRoot } from "../src/workspace-root.ts";

const ROOT = workspaceRoot();
const dirs: string[] = [];

async function tempDir(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "rendering-adaptation-"));
	dirs.push(dir);
	return dir;
}

afterEach(async () => {
	await Promise.all(
		dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
	);
});

describe("device matrix", () => {
	it("covers phone, tablet, foldable and desktop with a provenance line", () => {
		const kinds = new Set(DEFAULT_DEVICES.map((profile) => profile.kind));
		expect([...kinds].sort()).toEqual([
			"desktop",
			"foldable",
			"phone",
			"tablet",
		]);
		expect(DEFAULT_DEVICES.every((profile) => profile.source.length > 0)).toBe(
			true,
		);

		const unfolded = DEFAULT_DEVICES.find(
			(profile) => profile.id === "foldable-unfolded",
		);
		expect(unfolded?.displayFeature?.orientation).toBe("vertical");
		expect(unfolded?.posture).toBe("continuous");
	});

	it("orientation and rotation follow the reported viewport", () => {
		const phone = DEFAULT_DEVICES.find(
			(profile) => profile.id === "phone-portrait",
		);
		expect(phone && orientationOf(phone)).toBe("portrait");
		expect(phone && orientationOf(rotated(phone))).toBe("landscape");
	});

	it("a malformed file fails fast instead of silently using defaults", async () => {
		const dir = await tempDir();
		await writeFile(
			join(dir, "devices.json"),
			'{"version":1,"profiles":[{"id":"x"}]}',
		);
		await expect(loadDeviceProfiles(dir)).rejects.toThrow(/设备矩阵无效/u);
	});

	it("a project can add a device and remove a preset", async () => {
		const dir = await tempDir();
		await writeFile(
			join(dir, "devices.json"),
			JSON.stringify({
				version: 1,
				remove: ["desktop-1440"],
				profiles: [
					{
						id: "wide-1920",
						title: "宽屏 1920",
						kind: "desktop",
						width: 1920,
						height: 1080,
						mobile: false,
						pointer: "fine",
						source: "自定义",
					},
				],
			}),
		);
		const profiles = await loadDeviceProfiles(dir);
		expect(profiles.some((profile) => profile.id === "desktop-1440")).toBe(
			false,
		);
		expect(profiles.some((profile) => profile.id === "wide-1920")).toBe(true);
	});

	it("selecting an unknown device is a configuration error", () => {
		expect(() => selectProfiles(DEFAULT_DEVICES, ["nope"])).toThrow(
			/没有 nope/u,
		);
		expect(selectProfiles(DEFAULT_DEVICES, undefined)).toHaveLength(
			DEFAULT_DEVICES.length,
		);
	});
});

describe("type tiers", () => {
	it("without a tier file the built-in ramp applies and no source is claimed", async () => {
		const tiers = await loadTypeTiers({
			designSystemRoot: join(ROOT, "config/design-systems"),
			designSystem: "eastern",
		});
		expect(tiers.tiers.md).toEqual(DEFAULT_TIERS.md);
		// Nothing was read, so nothing is named as a decision.
		expect(tiers.sources).toEqual([]);
	});

	it("a project override wins for one tier only", async () => {
		const dir = await tempDir();
		await writeFile(
			join(dir, "font-tiers.json"),
			JSON.stringify({
				version: 1,
				ratio: 1.3,
				tiers: { md: { title: "标准+", multiplier: 1.05 } },
			}),
		);
		const tiers = await loadTypeTiers({
			designSystemRoot: join(ROOT, "config/design-systems"),
			designSystem: "eastern",
			workspace: dir,
		});

		expect(tiers.tiers.md.multiplier).toBe(1.05);
		expect(tiers.tiers.md.title).toBe("标准+");
		// The ratio is ramp-wide, so it reaches the tiers the file did not name.
		expect(tiers.tiers.sm.ratio).toBe(1.3);
		expect(tiers.sources.some((path) => path.endsWith("font-tiers.json"))).toBe(
			true,
		);
	});

	it("an invalid override fails instead of falling back silently", async () => {
		const dir = await tempDir();
		await writeFile(
			join(dir, "font-tiers.json"),
			JSON.stringify({ version: 1, tiers: { md: { multiplier: 9 } } }),
		);
		await expect(loadTypeTiers({ workspace: dir })).rejects.toThrow(
			/字体档位无效/u,
		);
	});

	it("compact captions never fall below 12px and scale with browser text size", () => {
		expect(rampPixels(DEFAULT_TIERS.sm).caption).toBe(12);
		expect(rampPixels(DEFAULT_TIERS.sm, 32).caption).toBe(24);
		expect(rampPixels(DEFAULT_TIERS.sm).body).toBe(14);
	});

	it("tokens stay relative and keep the ramp ordered", () => {
		const tokens = typeTokens(DEFAULT_TIERS.md);
		expect(tokens["body-size"]).toBe("1rem");
		expect(tokens["caption-size"]).toMatch(/rem/u);
		expect(rampPixels(DEFAULT_TIERS.md).display).toBeGreaterThan(
			rampPixels(DEFAULT_TIERS.md).body,
		);
	});
});

describe("IT standard pack", () => {
	it("loads the shipped pack and keeps each rule's own severity", async () => {
		const spec = await loadItSpec(join(ROOT, "config/standards"));
		expect(spec?.rules.length).toBeGreaterThan(0);

		// The shipped pack reports rather than blocks: style clauses stay advisory until a project raises them.
		const accessibility = spec?.rules.find((rule) => rule.kind === "axe");
		expect(accessibility && effectiveLevel(accessibility)).toBe("warn");
		expect(accessibility && basisOf(accessibility)).toContain("WCAG");
		// The supplied VIS explicitly describes auxiliary gradients on PDF page 2.
		expect(spec?.rules.some((rule) => rule.kind === "no-gradient")).toBe(false);
		const glass = spec?.rules.find(
			(rule) => rule.kind === "no-backdrop-filter",
		);
		expect(glass?.provenance.status).toBe("provisional");
	});

	it("a provisional rule can never fail the delivery", async () => {
		const spec = await loadItSpec(join(ROOT, "config/standards"));
		const provisional = spec?.rules.find(
			(rule) => rule.provenance.status === "provisional",
		);
		expect(provisional).toBeDefined();
		expect(provisional && effectiveLevel(provisional)).toBe("warn");
		expect(provisional && basisOf(provisional)).toContain("待甲方确认");
	});

	it("a missing pack means no IT checks, a broken one fails", async () => {
		const dir = await tempDir();
		expect(await loadItSpec(dir)).toBeUndefined();
		await writeFile(join(dir, "eastern-it.json"), '{"id":"x"}');
		await expect(loadItSpec(dir)).rejects.toThrow(/规范包无效/u);
	});
});
