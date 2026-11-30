import { loadConfig } from "../../config.ts";
import { assertCredential } from "../../core/infra/auth-storage.ts";
import { openDatabase } from "../../core/run/database.ts";
import { SqliteRunStore } from "../../core/run/sqlite-run-store.ts";
import { createRendering } from "../../services/rendering-service.ts";
import { workspaceConfig } from "../../workspace-root.ts";
import { parseCli, usage } from "./args.ts";
import { printOutcome, renderEvent } from "./render.ts";

async function main(): Promise<void> {
	const options = parseCli(process.argv.slice(2));
	if (!options) {
		console.log(usage());
		return;
	}

	let config = await loadConfig({
		...workspaceConfig(options.configFile),
		...(options.outDir === undefined ? {} : { outOverride: options.outDir }),
	});

	for (const model of config.models)
		assertCredential(config.agentDir, model.provider);

	if (options.target !== undefined) {
		const { resolveTarget } = await import("../../core/design/target.ts");
		config = { ...config, target: resolveTarget(options.target).id };
	}

	// Clarification loop: it only really asks in an interactive terminal.
	const { readlineAnswerer } = await import("./ask.ts");
	config = { ...config, answerer: readlineAnswerer() };

	const store = new SqliteRunStore(openDatabase(config.databasePath));
	const rendering = await createRendering({ config, store });
	try {
		console.log(
			`runtime ${config.runtime.id} · skills ${rendering.skills.length} · ${config.outDir}`,
		);

		const handle = rendering.run(options.input, {
			...(options.project === undefined ? {} : { project: options.project }),
		});
		const settled = handle.result.then(
			(outcome) => ({ outcome }),
			(error: unknown) => ({ error }),
		);
		const buffer = { text: "" };
		for await (const event of handle.events)
			renderEvent(event, options.verbose, buffer);

		const result = await settled;
		if ("error" in result) throw result.error;
		const outcome = result.outcome;
		printOutcome({
			files: outcome.files,
			provenance: outcome.result.rules.provenance,
			forbidden: outcome.result.rules.forbidden,
			report: outcome.result.state.report,
			id: outcome.id,
		});
	} finally {
		await rendering.close();
	}
}

main().catch((error: unknown) => {
	console.error(error instanceof Error ? error.message : String(error));
	process.exitCode = 1;
});
