/** Run and project identities as the client sees them, kept apart from the services that produce them. */

/** A run the server is currently holding. */
export interface ActiveRun {
	readonly id: string;
	readonly project: string;
	readonly userId: string;
	readonly status: "queued" | "running" | "paused";
	readonly cancelRequested: boolean;
}

/** A project as the sidebar sees it: directory identity plus display choices. */
export interface ProjectInfo {
	readonly slug: string;
	readonly name: string;
	readonly pinned: boolean;
	readonly updatedAt: string;
	readonly runs: number;
}
