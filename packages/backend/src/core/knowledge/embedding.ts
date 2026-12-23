import { z } from "zod";

/** Text embedding provider used to populate pgvector columns and run semantic retrieval. */
export interface KnowledgeEmbedder {
	readonly model: string;
	embed(
		texts: readonly string[],
		purpose?: "query" | "document",
	): Promise<readonly (readonly number[])[]>;
}

const responseSchema = z.object({
	data: z.array(z.object({ embedding: z.array(z.number()) })),
});

/**
 * OpenAI-compatible embedding endpoint. The PPT leaves the internal embedding service pending;
 * when its URL/model are supplied through environment variables, imports and searches use it.
 */
export function embeddingFromEnv(
	env: Readonly<Record<string, string | undefined>> = process.env,
): KnowledgeEmbedder | undefined {
	const url = env.RENDERING_EMBEDDING_URL?.trim();
	const model = env.RENDERING_EMBEDDING_MODEL?.trim();
	if (!url || !model) return undefined;
	const endpoint = url.endsWith("/embeddings")
		? url
		: `${url.replace(/\/+$/u, "")}/embeddings`;
	const key = env.RENDERING_EMBEDDING_API_KEY?.trim();
	const queryPrefix = env.RENDERING_EMBEDDING_QUERY_PREFIX?.replaceAll(
		"\\n",
		"\n",
	);
	return {
		model,
		async embed(texts, purpose = "document") {
			if (texts.length === 0) return [];
			const input =
				purpose === "query" &&
				queryPrefix !== undefined &&
				queryPrefix.length > 0
					? texts.map((text) => `${queryPrefix}${text}`)
					: texts;
			const response = await fetch(endpoint, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					...(key ? { authorization: `Bearer ${key}` } : {}),
				},
				body: JSON.stringify({ model, input }),
				signal: AbortSignal.timeout(30_000),
			});
			if (!response.ok) {
				throw new Error(`Embedding 服务返回 HTTP ${response.status}`);
			}
			const parsed = responseSchema.safeParse(await response.json());
			if (!parsed.success || parsed.data.data.length !== texts.length) {
				throw new Error("Embedding 服务返回的向量数量不匹配");
			}
			const embeddings = parsed.data.data.map((item) => item.embedding);
			if (
				embeddings.some((vector) =>
					vector.some((value) => !Number.isFinite(value)),
				)
			) {
				throw new Error("Embedding 服务返回了无效数值");
			}
			return embeddings;
		},
	};
}

export function vectorLiteral(vector: readonly number[]): string {
	if (vector.length === 0 || vector.some((value) => !Number.isFinite(value))) {
		throw new Error("向量必须包含有限数值");
	}
	return `[${vector.join(",")}]`;
}
