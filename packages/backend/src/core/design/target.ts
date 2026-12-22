export const PAGE_ENTRY = "dist/index.html";
export interface Target {
	readonly id: "static-html" | "react-vite" | "vue-vite" | "arkts";
	readonly title: string;
	readonly source: string;
	readonly writePaths: readonly string[];
	readonly vite: boolean;
	readonly checks: readonly string[];
}

const vite = {
	source: "src",
	writePaths: ["src/"],
	vite: true,
	checks: ["token-source", "viewport", "workspace-build", "experts", "browser"],
};

export const TARGETS: readonly Target[] = [
	{
		id: "static-html",
		title: "静态 HTML",
		source: PAGE_ENTRY,
		writePaths: [PAGE_ENTRY, "dist/assets/"],
		vite: false,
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
	},
	{ id: "react-vite", title: "React + Vite", ...vite },
	{ id: "vue-vite", title: "Vue + Vite", ...vite },
	{
		id: "arkts",
		title: "ArkTS（鸿蒙）",
		source: "entry/src/main/ets",
		writePaths: ["entry/src/main/ets/"],
		vite: false,
		checks: ["token-source", "workspace-build", "experts"],
	},
];

export function resolveTarget(id: string): Target {
	const target = TARGETS.find((target) => target.id === id);
	if (!target) throw new Error(`未知交付目标：${id}`);
	return target;
}
