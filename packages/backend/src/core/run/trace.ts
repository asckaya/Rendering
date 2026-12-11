/** One workflow step as a run's timeline shows it. */
export interface TraceEntry {
	readonly step: string;
	readonly title: string;
	readonly ms: number;
	readonly status: "done" | "skipped";
	readonly attempt?: number;
}
