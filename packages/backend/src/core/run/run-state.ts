import type { Artifact } from "./artifacts.ts";
import type { Finding } from "./checks.ts";
import type { Report } from "./report.ts";

/**
 * Delivery-facing state shared by every workflow.
 *
 * The runner and delivery service may inspect only these fields; anything else belongs to the
 * workflow that created it and must not leak into the engine.
 */
export interface RunState {
	artifacts: readonly Artifact[];
	artifactDir: string | undefined;
	/** Root document the preview should open; declared by the workflow, not inferred from a page name. */
	previewEntry?: string;
	findings: readonly Finding[];
	report: Report | undefined;
	/** Distinct keys let parallel graph nodes append without replacing each other's answers. */
	clarifications: Record<number, string>;
}
