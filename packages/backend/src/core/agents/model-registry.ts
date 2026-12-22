import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type ModelApi =
	| "openai-completions"
	| "openai-responses"
	| "anthropic-messages"
	| "google-generative-ai";

/**
 * One registry entry: experts pick by alias, credentials stay as environment variable names.
 *
 * The registry is supplied by `rendering.config.ts`. This module deliberately has no
 * default model: a generic harness must not silently pick a vendor, gateway or context size.
 */
export type ModelThinkingFormat =
	| "ant-ling"
	| "baseten"
	| "chat-template"
	| "deepseek"
	| "openai"
	| "openrouter"
	| "qwen"
	| "qwen-chat-template"
	| "string-thinking"
	| "together"
	| "zai";

export interface ModelCompat {
	readonly thinkingFormat?: ModelThinkingFormat | undefined;
}

export interface ModelConfig {
	/** Alias used by expert configuration. */
	readonly alias: string;
	/** Provider id, written into models.json. */
	readonly provider: string;
	readonly providerName?: string | undefined;
	readonly baseUrl: string;
	readonly api: ModelApi;
	/** Real model id sent to the API. */
	readonly modelId: string;
	readonly contextWindow?: number | undefined;
	readonly maxTokens?: number | undefined;
	readonly reasoning?: boolean | undefined;
	readonly input?: readonly ("text" | "image")[] | undefined;
	readonly compat?: ModelCompat | undefined;
}

/**
 * Materialise the registry into a semantically equivalent pi `models.json`.
 *
 * This is the only configuration → kernel-format boundary:
 * swapping kernels means writing another materialize, not changing the configuration shape.
 */
export function materializeModels(
	models: readonly ModelConfig[],
	agentDir: string,
): void {
	const providers: Record<string, unknown> = {};

	for (const model of models) {
		providers[model.provider] ??= {
			name: model.providerName ?? model.provider,
			baseUrl: model.baseUrl,
			api: model.api,
			authHeader: true,
			models: [],
		};

		const provider = providers[model.provider] as { models: unknown[] };

		provider.models.push({
			id: model.modelId,
			name: model.alias,
			// Undeclared capability stays text-only: never claim vision on the user's behalf.
			input: [...(model.input ?? ["text"])],
			...(model.reasoning === undefined ? {} : { reasoning: model.reasoning }),
			...(model.contextWindow === undefined
				? {}
				: { contextWindow: model.contextWindow }),
			...(model.maxTokens === undefined ? {} : { maxTokens: model.maxTokens }),
			...(model.compat === undefined ? {} : { compat: model.compat }),
		});
	}

	mkdirSync(agentDir, { recursive: true });
	writeFileSync(
		join(agentDir, "models.json"),
		`${JSON.stringify({ $schema: "https://pi.dev/schemas/models.schema.json", providers }, null, 2)}\n`,
		"utf8",
	);
}

/** Alias → provider/modelId; the runtime needs this full id. */
export function resolveModel(
	models: readonly ModelConfig[],
	alias: string | undefined,
): { provider: string; modelId: string } | undefined {
	const found =
		alias === undefined
			? models[0]
			: models.find((model) => model.alias === alias);
	return found
		? { provider: found.provider, modelId: found.modelId }
		: undefined;
}
