import type { Finding } from "../run/checks.ts";

/**
 * Page anchors (`data-ui-id`).
 *
 * One purpose: make "which region does this feedback refer to" have a definite answer.
 * Without anchors a comment can only cite screenshots and coordinates, and the model has to guess.
 */
export interface UiAnchor {
	readonly id: string;
	readonly tag: string;
	/** How often this anchor appears; duplicates are usually copied ids. */
	readonly count: number;
}

const ANCHOR = /<([a-z][\w-]*)\b[^>]*\bdata-ui-id\s*=\s*(["'])(.*?)\2/giu;

/**
 * Ids assembled at run time (`'flight-card-' + code`) are not static anchors: the literal fragment
 * in the source says nothing about the final id, so naming and uniqueness cannot be judged on it.
 * Real e2e runs produced exactly this false positive.
 */
function isStaticAnchor(id: string): boolean {
	return !/['"+$`{}]/u.test(id);
}

/** Extract every anchor in document order. */
export function collectAnchors(html: string): readonly UiAnchor[] {
	const counts = new Map<string, { tag: string; count: number }>();

	for (const match of html.matchAll(ANCHOR)) {
		const tag = (match[1] ?? "").toLowerCase();
		const id = match[3] ?? "";
		if (id.length === 0) continue;

		const existing = counts.get(id);
		counts.set(id, {
			tag: existing?.tag ?? tag,
			count: (existing?.count ?? 0) + 1,
		});
	}

	return [...counts.entries()].map(([id, value]) => ({
		id,
		tag: value.tag,
		count: value.count,
	}));
}

/** Anchor checks: missing, duplicated or badly named ids. */
export function anchorChecks(html: string): readonly Finding[] {
	const anchors = collectAnchors(html);

	if (anchors.length === 0) {
		return [
			{
				check: "可指认的区块",
				level: "warn",
				message: "页面没有 data-ui-id，后续反馈无法定位到区块",
				evidence: '给 section / 卡片 / 按钮加 data-ui-id="kebab-case"',
				owner: "page-designer",
			},
		];
	}

	const staticAnchors = anchors.filter((anchor) => isStaticAnchor(anchor.id));
	const findings: Finding[] = [
		{
			check: "可指认的区块",
			level: "pass",
			message: `共 ${anchors.length} 个锚点`,
			evidence: [
				...staticAnchors.slice(0, 8).map((anchor) => anchor.id),
				...(anchors.length > staticAnchors.length
					? [`另有 ${anchors.length - staticAnchors.length} 个运行期生成的锚点`]
					: []),
			].join(" · "),
		},
	];

	const duplicated = staticAnchors.filter((anchor) => anchor.count > 1);
	if (duplicated.length > 0) {
		findings.push({
			check: "锚点唯一",
			level: "fail",
			message: `${duplicated.length} 个 data-ui-id 重复`,
			evidence: duplicated
				.slice(0, 5)
				.map((anchor) => `${anchor.id}×${anchor.count}`)
				.join(" · "),
			owner: "page-designer",
		});
	}

	const badName = staticAnchors.filter(
		(anchor) => !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(anchor.id),
	);
	if (badName.length > 0) {
		findings.push({
			check: "锚点命名",
			level: "warn",
			message: `${badName.length} 个锚点不是 kebab-case`,
			evidence: badName
				.slice(0, 5)
				.map((anchor) => anchor.id)
				.join(" · "),
			owner: "page-designer",
		});
	}

	return findings;
}
