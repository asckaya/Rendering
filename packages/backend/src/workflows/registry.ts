import { WorkflowRegistry } from "../core/run/workflow-plugin.ts";
import { codeRevisionPlugin } from "./code-revision.ts";
import { documentsPlugin } from "./documents/index.ts";
import { pagePlugin } from "./page/plugin.ts";
import type { PageState } from "./page/state.ts";

/**
 * Application registry. Adding a workflow is a registration, not another branch in the runner;
 * the generic `WorkflowRegistry` itself does not know page or revision semantics.
 */
export const workflows = new WorkflowRegistry<PageState>()
	.register(pagePlugin)
	.register(codeRevisionPlugin)
	.register(documentsPlugin);
