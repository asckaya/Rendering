import type { AgentRuntime } from "./agent-runtime.ts";
import type { ModelConfig } from "./model-registry.ts";

/** Serializable runtime description: configuration files, HTTP requests and plugins can all pass it. */
export interface RuntimeSpec {
	readonly kind: string;
	readonly agentDir?: string;
	readonly thinkingLevel?: "off" | "minimal" | "low" | "medium" | "high";
	readonly tools?: readonly string[];
	readonly models?: readonly ModelConfig[];
}

export type RuntimeFactory = (spec: RuntimeSpec, cwd: string) => AgentRuntime;

const factories = new Map<string, RuntimeFactory>();

/**
 * Register a kernel. Adding Codex requires only:
 *
 *   registerRuntime('codex', (spec, cwd) => createCodexRuntime({ ... }));
 *
 * Orchestration, services and transports stay untouched. */
export function registerRuntime(kind: string, factory: RuntimeFactory): void {
	factories.set(kind, factory);
}

export function listRuntimes(): readonly string[] {
	return [...factories.keys()].sort();
}

export function createRuntime(spec: RuntimeSpec, cwd: string): AgentRuntime {
	const factory = factories.get(spec.kind);
	if (!factory) {
		throw new Error(
			`未注册的运行时：${spec.kind}（已注册：${listRuntimes().join(", ") || "无"}）`,
		);
	}
	return factory(spec, cwd);
}
