import { join } from "node:path";

/**
 * Every file the service keeps under `<root>/.rendering`.
 *
 * Paths are addressed by meaning, not by concatenation: a run's graph checkpoint, its journal and
 * its conversation live in one directory, and moving that directory must not mean chasing string
 * literals across services.
 */
export interface StatePaths {
	/** The `.rendering` directory itself. */
	readonly root: string;
	/** Parent of every run directory; the artifact service lists it. */
	readonly runs: string;
	readonly serverToken: string;
	readonly settings: string;
	readonly imports: string;
	readonly skillCache: string;
	readonly skillDrafts: string;
	readonly contractPlans: string;
	readonly contractCurrent: string;
	readonly contractReleases: string;
	readonly contractLock: string;
	/** Workspace knowledge base database and imported source files. */
	readonly knowledgeDb: string;
	readonly knowledge: string;
	/** The directory holding one run's graph, conversation and staging area. */
	run(id: string): string;
	conversation(id: string): string;
	graph(id: string): string;
	/** Previews the run staged for the client; see `run-preview.ts`. */
	context(id: string): string;
}

export function statePaths(root: string): StatePaths {
	const rendering = join(root, ".rendering");
	const run = (id: string) => join(rendering, "runs", id);
	return {
		root: rendering,
		runs: join(rendering, "runs"),
		serverToken: join(rendering, "server-token"),
		settings: join(rendering, "settings.json"),
		imports: join(rendering, "imports"),
		skillCache: join(rendering, "skill-cache"),
		skillDrafts: join(rendering, "skill-edits"),
		contractPlans: join(rendering, "contract-plans"),
		contractCurrent: join(rendering, "contract-current.json"),
		contractReleases: join(rendering, "contract-releases"),
		contractLock: join(rendering, "contract-update.lock"),
		knowledgeDb: join(rendering, "knowledge.db"),
		knowledge: join(rendering, "knowledge"),
		run,
		conversation: (id) => join(run(id), "conversation.json"),
		graph: (id) => join(run(id), "graph.sqlite"),
		context: (id) => join(run(id), "context"),
	};
}
