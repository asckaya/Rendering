import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

/**
 * Device matrix for adaptation checks.
 *
 * The matrix is data, not code: `config/devices.json` merges into the built-in presets by id,
 * so a project can add its own foldable or drop a baseline without touching the checker.
 * Every profile records where its numbers came from — a check that cites `source` can be judged,
 * an invented breakpoint cannot.
 */
type DeviceKind = "desktop" | "tablet" | "foldable" | "phone";
export type Orientation = "portrait" | "landscape";

interface DisplayFeature {
	/** A vertical hinge splits the screen left/right (side-by-side segments). */
	readonly orientation: "vertical" | "horizontal";
	readonly offset: number;
	/** Masked length centred on the offset; 0 for a seam with no hidden area. */
	readonly maskLength: number;
}

export interface DeviceProfile {
	readonly id: string;
	readonly title: string;
	readonly kind: DeviceKind;
	readonly width: number;
	readonly height: number;
	readonly mobile: boolean;
	/** Touch-first input; WCAG 2.5.5 raises the target minimum on coarse pointers. */
	readonly pointer: "fine" | "coarse";
	/** Foldable posture; `folded` is what turns segments into a hinged two-pane screen. */
	readonly posture?: "continuous" | "folded";
	readonly displayFeature?: DisplayFeature;
	/** Provenance line shown as check evidence. */
	readonly source: string;
}

const displayFeatureSchema = z
	.object({
		orientation: z.enum(["vertical", "horizontal"]),
		offset: z.number().int().nonnegative(),
		maskLength: z.number().int().nonnegative().default(0),
	})
	.strict();

const profileSchema = z
	.object({
		id: z
			.string()
			.min(1)
			.max(40)
			.regex(
				/^[a-z0-9]+(?:-[a-z0-9]+)*$/u,
				"设备 id 只能是小写字母、数字与连字符",
			),
		title: z.string().min(1).max(60),
		kind: z.enum(["desktop", "tablet", "foldable", "phone"]),
		width: z.number().int().min(240).max(4096),
		height: z.number().int().min(240).max(4096),
		mobile: z.boolean().default(false),
		pointer: z.enum(["fine", "coarse"]).default("coarse"),
		posture: z.enum(["continuous", "folded"]).optional(),
		displayFeature: displayFeatureSchema.optional(),
		source: z.string().min(1).max(200),
	})
	.strict();

const fileSchema = z
	.object({
		version: z.literal(1),
		/** Ids removed from the built-in matrix. */
		remove: z.array(z.string().min(1)).default([]),
		/** Profiles that override a built-in id or add a new one. */
		profiles: z.array(profileSchema).default([]),
	})
	.strict();

const DEVTOOLS = "Chrome DevTools 设备预设";

/**
 * Built-in presets. Sizes are CSS pixels of the reported viewport, not physical pixels,
 * which is what the page actually lays out in.
 */
export const DEFAULT_DEVICES: readonly DeviceProfile[] = [
	{
		id: "desktop-1440",
		title: "桌面 1440×900",
		kind: "desktop",
		width: 1440,
		height: 900,
		mobile: false,
		pointer: "fine",
		source: "项目交付基线（桌面最小工作宽度）",
	},
	{
		id: "tablet-portrait",
		title: "平板竖屏 768×1024",
		kind: "tablet",
		width: 768,
		height: 1024,
		mobile: true,
		pointer: "coarse",
		source: DEVTOOLS,
	},
	{
		id: "tablet-landscape",
		title: "平板横屏 1024×768",
		kind: "tablet",
		width: 1024,
		height: 768,
		mobile: true,
		pointer: "coarse",
		source: DEVTOOLS,
	},
	{
		id: "foldable-folded",
		title: "折叠屏·折叠 344×882",
		kind: "foldable",
		width: 344,
		height: 882,
		mobile: true,
		pointer: "coarse",
		posture: "folded",
		source: `${DEVTOOLS}（Galaxy Z Fold 5 折叠态）`,
	},
	{
		id: "foldable-unfolded",
		title: "折叠屏·展开 673×841",
		kind: "foldable",
		width: 673,
		height: 841,
		mobile: true,
		pointer: "coarse",
		posture: "continuous",
		// A vertical seam at the middle: that is what makes `horizontal-viewport-segments: 2` true.
		displayFeature: { orientation: "vertical", offset: 336, maskLength: 0 },
		source: `${DEVTOOLS}（Galaxy Z Fold 5 展开态）；铰链位置取屏宽中线，待甲方规格确认`,
	},
	{
		id: "phone-portrait",
		title: "手机竖屏 375×812",
		kind: "phone",
		width: 375,
		height: 812,
		mobile: true,
		pointer: "coarse",
		source: DEVTOOLS,
	},
	{
		id: "phone-landscape",
		title: "手机横屏 812×375",
		kind: "phone",
		width: 812,
		height: 375,
		mobile: true,
		pointer: "coarse",
		source: DEVTOOLS,
	},
];

export function orientationOf(profile: {
	readonly width: number;
	readonly height: number;
}): Orientation {
	return profile.width >= profile.height ? "landscape" : "portrait";
}

export function rotated(profile: DeviceProfile): DeviceProfile {
	return {
		...profile,
		id: `${profile.id}·rotated`,
		title: `${profile.title}（旋转）`,
		width: profile.height,
		height: profile.width,
	};
}

/**
 * Merge `config/devices.json` into the presets.
 *
 * A missing file is the normal case and yields the presets. A malformed file fails fast:
 * a silently ignored device matrix would make every adaptation result a guess.
 */
export async function loadDeviceProfiles(
	dir: string,
): Promise<readonly DeviceProfile[]> {
	let raw: string;
	try {
		raw = await readFile(join(dir, "devices.json"), "utf8");
	} catch (error) {
		if (isMissingPath(error)) return DEFAULT_DEVICES;
		throw error;
	}

	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch (error) {
		throw new Error(
			`设备矩阵不是合法 JSON：${join(dir, "devices.json")} —— ${error instanceof Error ? error.message : String(error)}`,
		);
	}

	const checked = fileSchema.safeParse(parsed);
	if (!checked.success) {
		const detail = checked.error.issues
			.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
			.join("; ");
		throw new Error(`设备矩阵无效：${join(dir, "devices.json")} —— ${detail}`);
	}

	const removed = new Set(checked.data.remove);
	const overrides = new Map(
		checked.data.profiles.map((profile) => [profile.id, toProfile(profile)]),
	);
	const seen = new Set<string>();
	const merged: DeviceProfile[] = [];

	for (const profile of DEFAULT_DEVICES) {
		if (removed.has(profile.id)) continue;
		seen.add(profile.id);
		merged.push(overrides.get(profile.id) ?? profile);
	}
	for (const profile of checked.data.profiles) {
		if (seen.has(profile.id)) continue;
		if (removed.has(profile.id))
			throw new Error(`设备矩阵同时删除并新增了 ${profile.id}`);
		merged.push(toProfile(profile));
	}

	return merged;
}

/**
 * Pick the profiles a task should be checked against.
 *
 * Unknown ids are a configuration error, never a silent fallback: checking the wrong device
 * and reporting "passed" is worse than refusing to check.
 */
export function selectProfiles(
	profiles: readonly DeviceProfile[],
	ids: readonly string[] | undefined,
): readonly DeviceProfile[] {
	if (ids === undefined || ids.length === 0) return profiles;
	const byId = new Map(profiles.map((profile) => [profile.id, profile]));
	return ids.map((id) => {
		const found = byId.get(id);
		if (!found) throw new Error(`设备矩阵里没有 ${id}`);
		return found;
	});
}

/** Zod output carries optional keys; the domain type omits them instead of holding `undefined`. */
function toProfile(profile: z.output<typeof profileSchema>): DeviceProfile {
	return {
		id: profile.id,
		title: profile.title,
		kind: profile.kind,
		width: profile.width,
		height: profile.height,
		mobile: profile.mobile,
		pointer: profile.pointer,
		source: profile.source,
		...(profile.posture === undefined ? {} : { posture: profile.posture }),
		...(profile.displayFeature === undefined
			? {}
			: { displayFeature: profile.displayFeature }),
	};
}

function isMissingPath(error: unknown): boolean {
	return (
		typeof error === "object" &&
		error !== null &&
		"code" in error &&
		error.code === "ENOENT"
	);
}
