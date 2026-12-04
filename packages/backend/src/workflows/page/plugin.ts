import { join } from "node:path";
import { PRODUCT_DIRS } from "../../core/config/product-dirs.ts";
import { resolveDesignProvider } from "../../core/design/integrations/index.ts";
import { readAuth } from "../../core/infra/auth-storage.ts";
import { defineWorkflowPlugin } from "../../core/run/workflow-plugin.ts";
import { pageWorkflow } from "./index.ts";
import type { PageState } from "./state.ts";

/**
 * The page workflow is one plugin, not the engine. Its page-specific roles, defaults and
 * artifact names stay here; the runner only sees a registered workflow.
 */
export const pagePlugin = defineWorkflowPlugin<PageState>({
	id: "page",
	create(context) {
		const config = context.config;
		return pageWorkflow({
			...(context.requestText === undefined
				? {}
				: { requestText: context.requestText }),
			...(context.contracts ? { contracts: context.contracts } : {}),
			...(config.browserExecutable
				? { browserExecutable: config.browserExecutable }
				: {}),
			...(context.spec === undefined ? {} : { spec: context.spec }),
			experts: context.experts,
			skills: [...context.skills],
			target: config.target,
			...(config.designSource === undefined
				? {}
				: { designSource: config.designSource }),
			outputDir: context.artifactsDir,
			...(context.continuationSource
				? {
						continuationSource: context.continuationSource,
						continuationReference: join(
							context.workspace,
							".conversation",
							context.id,
						),
					}
				: {}),
			theme: config.theme,
			...(context.answerer ? { answerer: context.answerer } : {}),
			designSystem: config.designSystem,
			themeMode: config.themeMode,
			...(context.feedback === undefined ? {} : { feedback: context.feedback }),
			...(config.template === undefined ? {} : { template: config.template }),
			designSystemRoot: join(context.resourceRoot, PRODUCT_DIRS.designSystems),
			templateRoot: join(context.resourceRoot, PRODUCT_DIRS.templates),
			standardsRoot: join(context.resourceRoot, PRODUCT_DIRS.standards),
			policiesRoot: join(context.resourceRoot, PRODUCT_DIRS.policies),
			devices: context.devices,
			fontScale: config.fontScale,
			maxRepairRounds: config.maxRepairRounds,
			...(config.designProvider === undefined
				? {}
				: {
						designProvider: withDesignToken(
							config.designProvider,
							config.agentDir,
						),
					}),
			...(config.uiKit === undefined ? {} : { uiKit: config.uiKit }),
		});
	},
});

/** Config carries only { id, ref }; the token comes from auth storage or the provider's env var. */
function withDesignToken(
	provider: {
		id: string;
		ref: string;
		baseUrl?: string | undefined;
		token?: string | undefined;
	},
	agentDir: string,
) {
	if (provider.token !== undefined && provider.token.length > 0)
		return provider;
	const saved = readAuth(agentDir)[`design:${provider.id}`]?.key;
	if (saved) return { ...provider, token: saved };
	const definition = resolveDesignProvider(provider.id);
	const envName = definition?.credentials[0];
	const fromEnv = envName === undefined ? undefined : process.env[envName];
	return fromEnv === undefined || fromEnv.length === 0
		? provider
		: { ...provider, token: fromEnv };
}
