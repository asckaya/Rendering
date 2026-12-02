import type { Tokens } from "../../core/design/design-tokens.ts";
import type { TypeTier } from "../../core/design/type-scale.ts";
import type { DemandRoute } from "../../core/routing/demand-routing.ts";
import type { HandoffRecord } from "../../core/routing/handoff.ts";
import type { Artifact } from "../../core/run/artifacts.ts";
import type { Finding } from "../../core/run/checks.ts";
import type { Report } from "../../core/run/report.ts";
import type { DesignSource } from "./design-source.ts";
import type { RoutePlan, SkillPlan } from "./prompts.ts";

/** Mutable page-workflow state: each step writes only its own keys. */
export interface PageState {
	/** The request as the user wrote it; reports cite this, not the task kind. */
	input: string;
	taskKind: string;
	/** Router plan: which stages this request needs. Undefined until the router has run. */
	route: RoutePlan | undefined;
	/** Skills the router picked per stage, already validated against the registry. */
	skillPlan: SkillPlan | undefined;
	/** Who handles this request; undefined when routing is not configured. */
	demand: DemandRoute | undefined;
	/** Set when the request was handed to a human team; the run then delivers a transfer note. */
	handoff: HandoffRecord | undefined;
	handoffArtifacts: readonly Artifact[];
	/** Type tier in effect for this run, so the report can name it instead of guessing. */
	typeTier: TypeTier | undefined;
	typeSources: readonly string[];
	/** Resolved tokens are checkpointed so resume does not repeat assembly or lose brand rules. */
	effectiveTokens?: Tokens;
	experts: Record<string, string>;
	preparation: Record<string, string>;
	manualRepair?: boolean;
	repairRevision?: number;
	html: string;
	findings: readonly Finding[];
	/** Advisory scan made at expert review, before any subsequent repair. */
	visualReview?: string;
	/** Source version covered by the current checks; absent in old checkpoints. */
	checkedSourceFingerprint?: string;
	report: Report | undefined;
	artifacts: readonly Artifact[];
	/** Conflicts and how they were handled during repair. */
	conflicts: ConflictRecord[];
	/** Prompt prefix fingerprint, used to decide whether the cache can be reused. */
	promptFingerprint?: import("../../core/agents/prompt-cache.ts").PromptFingerprint;
	/** Design advisor notes: reference for the implementation stage, not a spec to execute. */
	consultation: readonly string[];
	/** User answers in arrival order. Separate from optional expert advice; never merged by question id. */
	clarifications: readonly string[];
	/** Structured design source (optional): present only when the client supplied a design file. */
	design: DesignSource | undefined;
	/** Directory artifacts (a React dist, for example), used for whole-bundle copies. */
	artifactDir: string | undefined;
}

export function initialPageState(input = ""): PageState {
	return {
		input,
		taskKind: "unknown",
		route: undefined,
		skillPlan: undefined,
		demand: undefined,
		handoff: undefined,
		handoffArtifacts: [],
		typeTier: undefined,
		typeSources: [],
		experts: {},
		preparation: {},
		html: "",
		findings: [],
		report: undefined,
		artifacts: [],
		conflicts: [],
		consultation: [],
		clarifications: [],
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
