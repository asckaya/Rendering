import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { materializeModels } from "./core/agents/model-registry.ts";
import { createRuntime } from "./core/agents/runtime-factory.ts";
import {
	type FileConfig,
	fileConfigSchema,
} from "./core/config/config-schema.ts";
import type { ExpertConfig } from "./core/config/expert-config.ts";
import { loadExpertProfiles } from "./core/config/expert-profile.ts";
import { PRODUCT_DIRS } from "./core/config/product-dirs.ts";
import type { RenderingConfig } from "./core/config/spec.ts";
import { defaultBrowserConcurrency } from "./core/infra/browser-pool.ts";
import { defaultRunConcurrency } from "./core/run/run-scheduler.ts";
import { statePaths } from "./core/run/state-paths.ts";

const CONFIG_FILES = [
	"rendering.config.ts",
	"rendering.config.js",
	"rendering.config.mjs",
];

export interface LoadOptions {
	readonly values?: Partial<FileConfig>;
	readonly overrides?: Partial<FileConfig>;
	/** Base directory for user configuration and relative paths. */
	readonly cwd: string;
	/** Repository root, used to locate bundled skills and templates. */
	readonly root: string;
	/** Explicit configuration file, skipping discovery. */
	readonly configFile?: string;
	/** CLI override for the artifact directory. */
	readonly outOverride?: string;
}

/**
 * Load order: defaults → configuration file → environment variables.
 * Everything is merged then validated once, and failures name the field.
 */
export async function loadConfig(
	options: LoadOptions,
): Promise<RenderingConfig> {
	const file =
		options.values === undefined
			? await readConfigFile(options)
			: { ...options.values, configDir: options.cwd };
	let saved: Record<string, unknown> = {};
	try {
		saved = JSON.parse(
			await readFile(statePaths(options.root).settings, "utf8"),
		);
		if (!saved || Array.isArray(saved) || typeof saved !== "object")
			throw new Error("设置文件必须是对象");
		// `orchestrator` was removed with the strategy switch; old settings files must still load.
		delete (saved as Record<string, unknown>).orchestrator;
		for (const key of Object.keys(saved))
			if (!(key in fileConfigSchema.shape))
				throw new Error(`未知设置项：${key}`);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
	}
	for (const key of [
		"designProvider",
		"template",
		"uiKit",
		"designSource",
		"tools",
	])
		if (saved[key] === null) saved[key] = undefined;
	const merged = applyEnv({ ...file, ...saved, ...options.overrides });
	// Settings deliberately omit the design-provider token. Keep the existing secret when
	// the selected provider is unchanged instead of dropping it on the next save.
	merged.designProvider = keepDesignProviderToken(
		file.designProvider,
		merged.designProvider,
	);

	const resolved = fileConfigSchema.parse(merged);
	const models = resolved.models;
	if (models !== undefined)
		materializeModels(models, absolute(merged.configDir, resolved.agentDir));
	const base = merged.configDir;

	const profiles = await loadExpertProfiles(
		join(options.root, PRODUCT_DIRS.experts),
	);
	const skillRoots = resolved.skillRoots.map((dir) => absolute(base, dir));
	// Bundled skills always participate and come first: a bundled skill wins over an install of the same name.
	const builtinSkills = join(options.root, PRODUCT_DIRS.builtinSkills);
	if (!skillRoots.includes(builtinSkills)) skillRoots.unshift(builtinSkills);

	const managedBrowser = join(options.root, ".rendering/browser/launch-chrome");
	return {
		...(process.env.CHROME_PATH
			? { browserExecutable: process.env.CHROME_PATH }
			: existsSync(managedBrowser)
				? { browserExecutable: managedBrowser }
				: {}),
		skillRoots,
		skillPolicy: resolved.skillPolicy,
		outDir: absolute(base, options.outOverride ?? resolved.outDir),
		databasePath: absolute(base, resolved.database),
		agentDir: absolute(base, resolved.agentDir),
		rootDir: options.root,
		workspaceRoot: absolute(base, resolved.workspaceRoot),
		keepWorkspace: resolved.keepWorkspace,
		maxRepairRounds: resolved.maxRepairRounds,
		browserConcurrency:
			resolved.browserConcurrency ?? defaultBrowserConcurrency(),
		maxConcurrentRuns: resolved.maxConcurrentRuns ?? defaultRunConcurrency(),
		...(resolved.designProvider === undefined
			? {}
			: { designProvider: resolved.designProvider }),
		...(resolved.uiKit === undefined ? {} : { uiKit: resolved.uiKit }),
		experts: attachProfiles(
			(resolved.experts ?? []).map(normalizeExpert),
			profiles,
		),
		...(models === undefined ? {} : { models }),
		rules: (resolved.rules ?? []).map((rule) => ({
			id: rule.id,
			priority: rule.priority,
			values: rule.values,
			...(rule.forbid === undefined ? {} : { forbid: rule.forbid }),
		})),
		themeMode: resolved.themeMode,
		thinkingLevel: resolved.thinkingLevel,
		...(resolved.tools === undefined ? {} : { tools: resolved.tools }),
		designSystem: resolved.designSystem,
		...(resolved.template === undefined ? {} : { template: resolved.template }),
		workflowDir: absolute(base, resolved.workflowDir),
		workflow: resolved.workflow,
		timeoutMs: resolved.timeoutMs,
		target: resolved.target,
		...(resolved.designSource === undefined
			? {}
			: {
					designSource: {
						kind: resolved.designSource.kind,
						path: absolute(base, resolved.designSource.path),
					},
				}),
		theme: resolved.theme,
		fontScale: resolved.fontScale,
		runtime: createRuntime(
			{
				kind: "pi",
				agentDir: absolute(base, resolved.agentDir),
				thinkingLevel: resolved.thinkingLevel,
				...(resolved.tools === undefined ? {} : { tools: resolved.tools }),
				...(models === undefined ? {} : { models }),
			},
			options.cwd,
		),
	};
}

type MergedConfig = Partial<FileConfig> & { configDir: string };

function keepDesignProviderToken(
	base: MergedConfig["designProvider"],
	next: MergedConfig["designProvider"],
) {
	if (next === undefined || next.token !== undefined) return next;
	if (base === undefined || base.id !== next.id || base.token === undefined)
		return next;
	return { ...next, token: base.token };
}

async function readConfigFile(options: LoadOptions): Promise<MergedConfig> {
	const explicit = options.configFile;
	const path = explicit
		? resolve(options.cwd, explicit)
		: CONFIG_FILES.map((name) => join(options.cwd, name)).find((candidate) =>
				existsSync(candidate),
			);

	if (!path || !existsSync(path)) return { configDir: options.cwd };

	const module = (await import(
		`${pathToFileURL(path).href}?t=${Date.now()}`
	)) as {
		default?: unknown;
	};
	const raw = module.default ?? {};
	if (typeof raw !== "object" || raw === null) {
		throw new Error(`配置文件必须默认导出一个对象：${path}`);
	}

	return { ...(raw as Partial<FileConfig>), configDir: resolve(path, "..") };
}

/** Environment variables win, so CI and containers can override. */
function applyEnv(config: MergedConfig): MergedConfig {
	const env = process.env;
	return {
		...config,
		...(env.RENDERING_OUT === undefined ? {} : { outDir: env.RENDERING_OUT }),
		...(env.RENDERING_DB === undefined ? {} : { database: env.RENDERING_DB }),
		...(env.RENDERING_TIMEOUT === undefined
			? {}
			: { timeoutMs: Number(env.RENDERING_TIMEOUT) }),
		...(env.RENDERING_THINKING === undefined
			? {}
			: {
					thinkingLevel: env.RENDERING_THINKING as FileConfig["thinkingLevel"],
				}),
		...(env.RENDERING_BROWSERS === undefined
			? {}
			: { browserConcurrency: Number(env.RENDERING_BROWSERS) }),
		...(env.RENDERING_RUNS === undefined
			? {}
			: { maxConcurrentRuns: Number(env.RENDERING_RUNS) }),
	};
}

function absolute(base: string, path: string): string {
	return isAbsolute(path) ? path : resolve(base, path);
}

/** Type helper for configuration files: types only, no runtime processing. */
export function defineConfig(config: Partial<FileConfig>): Partial<FileConfig> {
	return config;
}

/** The role contract lives next to the configuration, one directory per expert. */
function attachProfiles(
	experts: readonly ExpertConfig[],
	profiles: ReadonlyMap<string, string>,
): readonly ExpertConfig[] {
	return experts.map((expert) => {
		const instructions = profiles.get(expert.id);
		return instructions === undefined ? expert : { ...expert, instructions };
	});
}

function normalizeExpert(expert: {
	readonly id: string;
	readonly title: string;
	readonly brief: string;
	readonly skills: ReadonlyArray<string>;
	readonly mcp: ReadonlyArray<string>;
	readonly tools?: ReadonlyArray<string> | undefined;
	readonly designTools?: ReadonlyArray<string> | undefined;
	readonly thinkingLevel?: ExpertConfig["thinkingLevel"];
	readonly model?: string | undefined;
}): ExpertConfig {
	return {
		id: expert.id,
		title: expert.title,
		brief: expert.brief,
		skills: [...expert.skills],
		mcp: [...expert.mcp],
		...(expert.tools === undefined ? {} : { tools: [...expert.tools] }),
		...(expert.designTools === undefined
			? {}
			: { designTools: [...expert.designTools] }),
		...(expert.thinkingLevel === undefined
			? {}
			: { thinkingLevel: expert.thinkingLevel }),
		...(expert.model === undefined ? {} : { model: expert.model }),
	};
}
