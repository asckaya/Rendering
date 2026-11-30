import { createPiRuntime } from "./pi-adapter.ts";
import { type RuntimeSpec, registerRuntime } from "./runtime-registry.ts";

// Built-in kernel: pi. Other kernels register themselves through registerRuntime in a plugin.
registerRuntime("pi", (spec: RuntimeSpec, cwd) =>
	createPiRuntime({
		cwd,
		...(spec.agentDir === undefined ? {} : { agentDir: spec.agentDir }),
		...(spec.thinkingLevel === undefined
			? {}
			: { thinkingLevel: spec.thinkingLevel }),
		...(spec.tools === undefined ? {} : { tools: spec.tools }),
		...(spec.models === undefined ? {} : { models: spec.models }),
	}),
);

export { createRuntime } from "./runtime-registry.ts";
