import type { Artifact } from "../../core/artifacts.ts";
import type { Finding } from "../../core/checks.ts";
import type { Report } from "../../core/report.ts";
import type { DesignSource } from "./design-source.ts";

/** Mutable page-workflow state: each step writes only its own keys, so parallel steps never overwrite each other. */
export interface PageState {
	taskKind: string;
	experts: Record<string, string>;
	html: string;
	findings: readonly Finding[];
	report: Report | undefined;
	artifacts: readonly Artifact[];
	/** Conflicts and how they were handled during repair. */
	conflicts: ConflictRecord[];
	/** Prompt prefix fingerprint, used to decide whether the cache can be reused. */
	promptFingerprint?: import("../../core/prompt-cache.ts").PromptFingerprint;
	/** Design advisor notes: reference for the implementation stage, not a spec to execute. */
	consultation: readonly string[];
	/** Structured design source (optional): present only when the client supplied a design file. */
	design: DesignSource | undefined;
	/** Directory artifacts (a React dist, for example), used for whole-bundle copies. */
	artifactDir: string | undefined;
}

export function initialPageState(): PageState {
	return {
		taskKind: "unknown",
		experts: {},
		html: "",
		findings: [],
		report: undefined,
		artifacts: [],
		conflicts: [],
		consultation: [],
		design: undefined,
		artifactDir: undefined,
	};
}

/** One repair pass is one conflict record; requirement #26 asks for exactly this evidence. */
export interface ConflictRecord {
	readonly round: number;
	readonly owner: string;
	readonly issues: readonly string[];
	readonly resolution: "fixed" | "still-failing" | "aborted";
}
