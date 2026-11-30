import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { z } from "zod";
import { redact } from "../../../utils/redact.ts";
import { readAuth } from "../../infra/auth-storage.ts";
import type { DesignProvider } from "../integrations/types.ts";
import { designToolName, requireDesignTools } from "./design-tools.ts";

const argumentsSchema = z.object({ ref: z.string().trim().min(1) }).strict();

export interface DesignToolOptions {
	readonly ids: readonly string[];
	readonly agentDir: string;
	/** Accepts only URLs supplied through user configuration and never exposes the address as a model argument. */
	readonly baseUrls?: Readonly<Record<string, string>>;
}

/** The installed SDK validates plain JSON Schema as well as TypeBox schemas. */
const parameters = {
	type: "object",
	properties: {
		ref: {
			type: "string",
			minLength: 1,
			description: "设计文件 id；Figma 使用 file key",
		},
	},
	required: ["ref"],
	additionalProperties: false,
};

export function createDesignTools(
	options: DesignToolOptions,
): ToolDefinition[] {
	return requireDesignTools(options.ids).map((provider) =>
		designTool(provider, options),
	);
}

function designTool(
	provider: DesignProvider,
	options: DesignToolOptions,
): ToolDefinition {
	return {
		name: designToolName(provider.id),
		label: `读取 ${provider.title}`,
		description: `读取 ${provider.title} 设计文件，返回颜色、字体与组件清单。只传文件 id；认证由应用处理。`,
		promptSnippet: `读取 ${provider.title} 的设计信息`,
		parameters,
		executionMode: "parallel",
		annotations: { readOnlyHint: true, destructiveHint: false },
		async execute(_callId, raw, signal) {
			signal?.throwIfAborted();
			const { ref } = argumentsSchema.parse(raw);
			const token = savedToken(options.agentDir, provider.id);
			if (!token?.trim())
				throw new Error(
					`未配置 ${provider.title} 访问令牌，请先在设置中保存设计工具凭据`,
				);
			const baseUrl = trustedBaseUrl(
				provider.id,
				options.baseUrls?.[provider.id],
			);
			try {
				const payload = await provider.fetch({
					ref,
					token,
					...(baseUrl === undefined ? {} : { baseUrl }),
					...(signal === undefined ? {} : { signal }),
				});
				signal?.throwIfAborted();
				// Providers can echo request headers in errors or metadata. Keep that
				// boundary free of credentials before either results or errors reach the model.
				const text = JSON.stringify(cleanJson(payload, token));
				return {
					content: [{ type: "text", text }],
					details: { provider: provider.id },
				};
			} catch (error) {
				signal?.throwIfAborted();
				throw new Error(
					clean(error instanceof Error ? error.message : String(error), token),
				);
			}
		},
	};
}

function savedToken(agentDir: string, id: string): string | undefined {
	try {
		const credential = readAuth(agentDir)[`design:${id}`];
		return credential?.type === "api_key" && typeof credential.key === "string"
			? credential.key
			: undefined;
	} catch {
		// JSON syntax errors can include the original file contents, including keys.
		throw new Error("无法读取设计工具凭据，请检查凭据文件或在设置中重新保存");
	}
}

function trustedBaseUrl(
	id: string,
	configured: string | undefined,
): string | undefined {
	// Figma always uses its official API in native tools. A project prompt must
	// not redirect an application-managed credential to a model-chosen host.
	if (id === "figma") return undefined;
	if (!configured)
		throw new Error(
			"请先在聊天栏的任务选项「设计参考」中配置 Penpot 自托管地址",
		);
	const parsed = new URL(configured);
	if (
		!["http:", "https:"].includes(parsed.protocol) ||
		parsed.username ||
		parsed.password ||
		parsed.search ||
		parsed.hash
	)
		throw new Error(
			"设计服务地址必须为不含用户名、密码、查询参数或片段的 HTTP(S) 地址",
		);
	return parsed.href.replace(/\/+$/u, "");
}

function clean(text: string, token: string): string {
	return redact(text.replaceAll(token, "[已隐藏凭据]"));
}

function cleanJson(value: unknown, token: string): unknown {
	if (typeof value === "string") return clean(value, token);
	if (Array.isArray(value)) return value.map((item) => cleanJson(item, token));
	if (value !== null && typeof value === "object")
		return Object.fromEntries(
			Object.entries(value).map(([key, item]) => [
				clean(key, token),
				cleanJson(item, token),
			]),
		);
	return value;
}
