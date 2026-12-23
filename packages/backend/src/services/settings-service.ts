import { createHash } from "node:crypto";
import { mkdir, readdir, rename, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { loadConfig } from "../config.ts";
import { fileConfigSchema } from "../core/config/config-schema.ts";
import {
	assertExpertId,
	readExpertProfile,
	removeExpertProfile,
	writeExpertProfile,
} from "../core/config/expert-profile.ts";
import { PRODUCT_DIRS } from "../core/config/product-dirs.ts";
import type { RenderingConfig } from "../core/config/spec.ts";
import { listDesignSystemCatalog } from "../core/design/design-system.ts";
import { THEMES, themeInfo } from "../core/design/design-tokens.ts";
import {
	DESIGN_PROVIDERS,
	UI_KITS,
} from "../core/design/integrations/index.ts";
import { TARGETS } from "../core/design/target.ts";
import { hasCredential, setCredential } from "../core/infra/auth-storage.ts";
import { statePaths } from "../core/run/state-paths.ts";
import {
	loadWorkflowSpec,
	loadWorkflowSpecs,
	type WorkflowSpec,
} from "../core/run/workflow-spec.ts";
import {
	loadSkillRoots,
	skillDesignSystems,
} from "../core/skills/skill-registry.ts";
import { pageWorkflow } from "../workflows/page/index.ts";
import type { Rendering } from "./rendering-service.ts";
import {
	type EditableSettings,
	type SettingsSnapshot,
	settingsSchema,
} from "./settings-types.ts";

export class SettingsError extends Error {
	readonly status: number;
	constructor(message: string, status = 400) {
		super(message);
		this.status = status;
	}
}
function fields(rendering: Rendering): EditableSettings {
	const config = rendering.configuration();
	const {
		database: _database,
		skillPolicy: _skillPolicy,
		agentDir: _agentDir,
		workspaceRoot: _workspaceRoot,
		outDir: _outDir,
		workflowDir: _workflowDir,
		designProvider,
		...rest
	} = fileConfigSchema.parse({ ...config, database: config.databasePath });
	return settingsSchema.parse({
		...rest,
		...(designProvider
			? {
					designProvider: {
						id: designProvider.id,
						ref: designProvider.ref,
						...(designProvider.baseUrl
							? { baseUrl: designProvider.baseUrl }
							: {}),
					},
				}
			: {}),
	});
}
function revision(settings: EditableSettings) {
	return createHash("sha256")
		.update(JSON.stringify(settings))
		.digest("hex")
		.slice(0, 20);
}
async function directories(root: string) {
	return (await readdir(root, { withFileTypes: true }))
		.filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
		.map((entry) => entry.name)
		.sort();
}
function expertReferences(workflows: readonly WorkflowSpec[]) {
	return workflows.flatMap((workflow) =>
		[
			...new Set(
				workflow.steps.flatMap((step) => (step.role ? [step.role] : [])),
			),
		].map((expertId) => ({
			expertId,
			workflowId: workflow.id,
			workflowTitle: workflow.title,
		})),
	);
}
export function createSettingsService(rendering: Rendering) {
	let saving = false;

	/** A profile belongs to a configured expert; asking for an unknown one is a 404, not a new file. */
	function assertExpert(config: RenderingConfig, id: string) {
		assertExpertId(id);
		if (!config.experts.some((expert) => expert.id === id))
			throw new SettingsError(`没有这个专家：${id}`, 404);
	}

	async function reload() {
		const config = rendering.configuration();
		await rendering.configure(
			await loadConfig({
				cwd: config.rootDir,
				root: config.rootDir,
				values: fileConfigSchema.parse({
					...config,
					database: config.databasePath,
				}),
			}),
		);
	}
	async function snapshot(): Promise<SettingsSnapshot> {
		const config = rendering.configuration();
		const settings = fields(rendering);
		const [designSystems, templates, workflows] = await Promise.all([
			listDesignSystemCatalog(join(config.rootDir, PRODUCT_DIRS.designSystems)),
			directories(join(config.rootDir, PRODUCT_DIRS.templates)),
			loadWorkflowSpecs(config.workflowDir),
		]);
		return {
			settings,
			revision: revision(settings),
			paths: {
				database: config.databasePath,
				workspace: config.workspaceRoot,
				credentials: config.agentDir,
			},
			locked: Object.entries({
				timeoutMs: process.env.RENDERING_TIMEOUT,
				thinkingLevel: process.env.RENDERING_THINKING,
			})
				.filter(([, value]) => value !== undefined)
				.map(([key]) => key),
			credentials: [
				...new Set([
					...(config.models ?? []).map((model) => model.provider),
					...DESIGN_PROVIDERS.map((provider) => `design:${provider.id}`),
				]),
			].map((provider) => ({
				provider,
				configured: hasCredential(config.agentDir, provider),
			})),
			catalog: {
				expertReferences: expertReferences(workflows),
				skills: rendering.skills.map((skill) => ({
					name: skill.meta.name,
					description: skill.meta.description,
					designSystems: skillDesignSystems(skill),
				})),
				builtinSkillRoot: join(config.rootDir, PRODUCT_DIRS.builtinSkills),
				tools: [
					{
						id: "read",
						title: "读取文件",
						description: "查看项目文件与设计资料",
					},
					{
						id: "grep",
						title: "搜索内容",
						description: "在任务目录和授权资料中定位代码和文字",
					},
					{
						id: "ls",
						title: "查看目录",
						description: "列出任务目录和授权资料中的文件",
					},
					{
						id: "text",
						title: "文本管道",
						description: "组合 cat、grep、awk 等命令处理授权文本",
					},
					{
						id: "diagnose",
						title: "语法诊断",
						description: "检查 HTML、CSS 和 JavaScript 语法",
					},
					{
						id: "format_html",
						title: "格式化 HTML",
						description: "统一 HTML 及内联样式和脚本的排版",
					},
					{
						id: "write",
						title: "创建文件",
						description: "生成页面、样式和交付文档",
					},
					{
						id: "append",
						title: "追加内容",
						description: "分批向可写文件末尾追加文本",
					},
					{
						id: "edit",
						title: "修改文件",
						description: "编辑现有页面与项目文件",
					},
					{
						id: "import_asset",
						title: "导入素材",
						description: "将授权资料中的素材复制或嵌入页面源码",
					},
				],
				designSystems,
				templates,
				themes: THEMES.map(themeInfo),
				targets: TARGETS.map(({ id, title }) => ({ id, title })),
				uiKits: UI_KITS.map(({ id, title, targets }) => ({
					id,
					title,
					targets,
				})),
				designProviders: DESIGN_PROVIDERS.map(
					({ id, title, available, unavailableReason }) => ({
						id,
						title,
						available,
						unavailableReason,
					}),
				),
				workflows: workflows.map((spec) => {
					try {
						pageWorkflow({
							spec,
							experts: config.experts,
							skills: [...rendering.skills],
							theme: config.theme,
							target: config.target,
						});
						return {
							id: spec.id,
							title: spec.title,
							available: true,
							reason: "",
						};
					} catch (error) {
						return {
							id: spec.id,
							title: spec.title,
							available: false,
							reason: error instanceof Error ? error.message : String(error),
						};
					}
				}),
			},
		};
	}
	return {
		snapshot,
		async save(body: Record<string, unknown>) {
			if (saving)
				throw new SettingsError("另一份设置正在保存，请稍后重试。", 409);
			saving = true;
			try {
				const before = await snapshot();
				if (body.revision !== before.revision)
					throw new SettingsError("配置已发生变化。请重新读取后再保存。", 409);
				const parsed = settingsSchema.safeParse(body.settings);
				if (!parsed.success)
					throw new SettingsError(
						parsed.error.issues
							.map((issue) => `${issue.path.join(".")}: ${issue.message}`)
							.join("；"),
					);
				const settings = parsed.data;
				if (!THEMES.some((theme) => theme.id === settings.theme))
					throw new SettingsError("未知的主题");
				for (const key of before.locked)
					if (
						settings[key as keyof EditableSettings] !==
						before.settings[key as keyof EditableSettings]
					)
						throw new SettingsError(
							`${key} 由环境变量指定，不能在客户端覆盖。`,
						);
				if (!before.catalog.targets.some((item) => item.id === settings.target))
					throw new SettingsError("未知的交付目标");
				if (
					settings.designSystem &&
					!before.catalog.designSystems.some(
						(item) => item.id === settings.designSystem,
					)
				)
					throw new SettingsError("设计系统不存在");
				if (
					settings.template &&
					!before.catalog.templates.includes(settings.template)
				)
					throw new SettingsError("设计模板不存在");
				const kit = before.catalog.uiKits.find(
					(item) => item.id === settings.uiKit,
				);
				if (settings.uiKit && !kit?.targets.includes(settings.target))
					throw new SettingsError("组件库与交付目标不匹配");
				if (settings.models?.length === 0)
					throw new SettingsError("至少需要一个模型");
				const aliases = new Set<string>();
				const providers = new Map<string, string>();
				for (const model of settings.models ?? []) {
					if (aliases.has(model.alias))
						throw new SettingsError(`模型别名重复：${model.alias}`);
					aliases.add(model.alias);
					const connection = `${model.api}:${model.baseUrl}`;
					if (
						providers.has(model.provider) &&
						providers.get(model.provider) !== connection
					)
						throw new SettingsError(
							`服务商 ${model.provider} 的协议和地址必须一致`,
						);
					providers.set(model.provider, connection);
				}
				const config = rendering.configuration();
				const skills = await loadSkillRoots(
					(settings.skillRoots ?? config.skillRoots).map((root) =>
						resolve(config.rootDir, root),
					),
				);
				const availableSkills = new Set(skills.map((skill) => skill.meta.name));
				const expertIds = new Set<string>();
				for (const expert of settings.experts ?? config.experts) {
					if (expertIds.has(expert.id))
						throw new SettingsError(`专家标识重复：${expert.id}`);
					expertIds.add(expert.id);
					if (expert.model && !aliases.has(expert.model))
						throw new SettingsError(
							`专家 ${expert.title} 指定的模型不存在：${expert.model}`,
						);
					for (const name of expert.skills)
						if (!availableSkills.has(name))
							throw new SettingsError(
								`专家 ${expert.title} 使用了不存在的技能：${name}`,
							);
					for (const id of expert.designTools ?? [])
						if (
							!DESIGN_PROVIDERS.some(
								(provider) => provider.id === id && provider.available,
							)
						)
							throw new SettingsError(
								`专家 ${expert.title} 的设计工具暂不可用：${id}`,
							);
					if (expert.mcp.length)
						throw new SettingsError(
							`专家 ${expert.title} 配置了尚未接入的 MCP 连接，请先移除该连接。`,
						);
				}
				for (const expert of config.experts) {
					if (expertIds.has(expert.id)) continue;
					const references = before.catalog.expertReferences.filter(
						(reference) => reference.expertId === expert.id,
					);
					if (references.length)
						throw new SettingsError(
							`专家「${expert.title}」正在被协作流程「${references.map((reference) => reference.workflowTitle).join("」「")}」使用，请先调整流程中的专家分工。`,
						);
				}
				const spec = await loadWorkflowSpec(
					config.workflowDir,
					settings.workflow,
				);
				try {
					pageWorkflow({
						spec,
						experts: settings.experts ?? config.experts,
						skills: [...skills],
						theme: settings.theme,
						target: settings.target,
					});
				} catch (error) {
					throw new SettingsError(
						error instanceof Error ? error.message : String(error),
					);
				}
				const cleared = Object.fromEntries(
					["designProvider", "template", "uiKit", "designSource", "tools"].map(
						(key) => [key, settings[key as keyof EditableSettings]],
					),
				);
				const next = await loadConfig({
					cwd: config.rootDir,
					root: config.rootDir,
					values: fileConfigSchema.parse({
						...config,
						database: config.databasePath,
					}),
					overrides: { ...settings, ...cleared },
				});
				const path = statePaths(config.rootDir).settings;
				const temporary = `${path}.tmp`;
				await mkdir(statePaths(config.rootDir).root, { recursive: true });
				const persisted = {
					...settings,
					...Object.fromEntries(
						[
							"designProvider",
							"template",
							"uiKit",
							"designSource",
							"tools",
						].map((key) => [
							key,
							settings[key as keyof EditableSettings] ?? null,
						]),
					),
				};
				await writeFile(temporary, `${JSON.stringify(persisted, null, 2)}\n`, {
					mode: 0o600,
				});
				await rendering.configure(next);
				try {
					await rename(temporary, path);
				} catch (error) {
					await rendering.configure(config);
					throw error;
				}
				return snapshot();
			} finally {
				saving = false;
			}
		},
		async expertInstructions(id: string) {
			const config = rendering.configuration();
			assertExpert(config, id);
			return {
				id,
				text: await readExpertProfile(
					join(config.rootDir, PRODUCT_DIRS.experts),
					id,
				),
			};
		},
		async saveExpertInstructions(id: string, text: string) {
			const config = rendering.configuration();
			assertExpert(config, id);
			const stored = await writeExpertProfile(
				join(config.rootDir, PRODUCT_DIRS.experts),
				id,
				text,
			);
			await reload();
			return { id, text: stored };
		},
		async clearExpertInstructions(id: string) {
			const config = rendering.configuration();
			assertExpert(config, id);
			await removeExpertProfile(join(config.rootDir, PRODUCT_DIRS.experts), id);
			await reload();
			return { id, removed: true };
		},
		async credential(body: Record<string, unknown>) {
			const config = rendering.configuration();
			if (
				typeof body.provider !== "string" ||
				(!(config.models ?? []).some(
					(model) => model.provider === body.provider,
				) &&
					!DESIGN_PROVIDERS.some(
						(provider) => `design:${provider.id}` === body.provider,
					))
			)
				throw new SettingsError("请选择已配置的模型服务商");
			if (typeof body.key !== "string" || !body.key.trim())
				throw new SettingsError("密钥不能为空");
			setCredential(config.agentDir, body.provider, body.key.trim());
			return { ok: true };
		},
	};
}
