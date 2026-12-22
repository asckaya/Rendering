/**
 * Delivery target: decides what counts as output, how to build it and which checks run.
 *
 * Requests cover Vue / React / ArkTS and different component libraries,
 * so the delivery contract cannot be one self-contained HTML file.
 */
export interface Target {
	readonly id: string;
	readonly title: string;
	/** Install command, run once before implementation. Empty when dependencies are not needed. */
	readonly install?: string;
	/** Lockfile written by the install command, when the package manager supports one. */
	readonly lockfile?: string;
	/** Build command, run inside the project directory. Empty when not needed. */
	readonly build?: string;
	/** Source location the implementer edits. Defaults to the first artifact. */
	readonly source?: string;
	/** Candidate deliverables, file or directory; the first that exists wins. */
	readonly artifacts: readonly string[];
	/** Enabled check ids; unlisted checks do not run, which avoids false positives. */
	readonly checks: readonly string[];
	/** The deliverable is a static page that can be opened in preview. */
	readonly preview: boolean;
}

export const TARGETS: readonly Target[] = [
	{
		id: "static-html",
		title: "静态 HTML",
		artifacts: ["dist/index.html", "index.html"],
		checks: [
			"token-source",
			"structure",
			"viewport",
			"page-content",
			"component-library",
			"expert-contract",
			"workspace-build",
			"experts",
			"browser",
		],
		preview: true,
	},
	{
		id: "react-vite",
		title: "React + Vite",
		install: "pnpm install --prefer-offline",
		lockfile: "pnpm-lock.yaml",
		build: "pnpm build",
		source: "src",
		artifacts: ["dist"],
		// React may style through CSS-in-JS, so inline styles are not checked; the framework owns structure, so header/footer is skipped.
		checks: [
			"token-source",
			"viewport",
			"workspace-build",
			"experts",
			"browser",
		],
		preview: true,
	},
	{
		id: "vue-vite",
		title: "Vue + Vite",
		install: "pnpm install --prefer-offline",
		lockfile: "pnpm-lock.yaml",
		build: "pnpm build",
		source: "src",
		artifacts: ["dist"],
		checks: [
			"token-source",
			"viewport",
			"workspace-build",
			"experts",
			"browser",
		],
		preview: true,
	},
	{
		id: "arkts",
		title: "ArkTS（鸿蒙）",
		// Needs the DevEco toolchain; this repository does not build it.
		artifacts: ["entry/src/main/ets", "dist"],
		checks: ["token-source", "workspace-build", "experts"],
		preview: false,
	},
];

const FALLBACK_TARGET: Target = {
	id: "static-html",
	title: "静态页面",
	artifacts: ["dist/index.html"],
	checks: ["structure", "tokens", "responsive", "inline-style", "artifact"],
	preview: true,
};

/**
 * Entry of a single-file target (e.g. `dist/index.html` for static pages).
 *
 * Directory targets (React / Vue `dist/`) return undefined: the deliverable is the whole bundle
 * and its entry belongs to the build tool, not to this file.
 */
export function entryOf(target: Target): string | undefined {
	return target.artifacts.find((item) => item.endsWith(".html"));
}

/** Where the implementer writes source, before the build produces the deliverable. */
export function sourceOf(target: Target): string {
	return target.source ?? entryOf(target) ?? target.artifacts[0] ?? "src";
}

/**
 * Entry the browser checks open.
 *
 * Directory targets conventionally use their `index.html`; that is not the delivery contract,
 * only the way preview opens them (and Vite's default).
 */
export function previewEntryOf(target: Target): string | undefined {
	if (!target.preview) return undefined;

	const single = entryOf(target);
	if (single !== undefined) return single;

	const dir = target.artifacts.find((item) => !item.includes("."));
	return dir === undefined ? undefined : `${dir}/index.html`;
}

export function resolveTarget(id: string): Target {
	return TARGETS.find((target) => target.id === id) ?? FALLBACK_TARGET;
}
