import { stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { loadConfig } from "../../config.ts";
import { createLogger } from "../../utils/log.ts";
import { workspaceConfig } from "../../workspace-root.ts";
import { startCluster, workerCount } from "./cluster.ts";
import { DEFAULT_PORT, serve } from "./index.ts";

const log = createLogger("server");

const { values } = parseArgs({
	allowPositionals: false,
	options: {
		port: { type: "string" },
		host: { type: "string" },
		config: { type: "string" },
		root: { type: "string" },
		workers: { type: "string" },
	},
});

async function start(): Promise<void> {
	// A built server cannot infer the workspace from its own module path, so the caller names it.
	const root = resolve(values.root ?? process.cwd());
	const config = await loadConfig({
		...workspaceConfig(values.config),
		cwd: root,
		root,
	});

	// Host the built renderer when it exists: one process is the whole web deployment.
	const rendererDir = join(config.rootDir, "apps/web/dist");
	const server = await serve({
		config,
		reusePort: workers > 1,
		...(await stat(rendererDir).then(
			() => ({ rendererDir }),
			() => ({}),
		)),
		...(values.port === undefined ? {} : { port: Number(values.port) }),
		...(values.host === undefined ? {} : { host: values.host }),
	});

	// The token stays on disk at mode 0600; logging it would put a credential in every log sink.
	log.info("listening", {
		url: server.url,
		tokenFile: join(config.workspaceRoot, "server-token"),
		worker: process.env.RENDERING_WORKER_ID ?? "primary",
	});

	for (const signal of ["SIGINT", "SIGTERM"] as const) {
		process.on(signal, () => {
			log.info("stopping", { signal });
			void server.close().then(() => process.exit(0));
		});
	}
}

const workers = workerCount(values.workers);
if (workers > 1 && Number(values.port) === 0)
	throw new Error("多 worker 需要指定固定监听端口");
process.env.RENDERING_WORKERS = String(workers);
// Worker ids must be stable across restarts and unique across every process sharing the database.
// The port is both; `RENDERING_WORKER_ID` overrides it for deployments that assign their own ids.
const base =
	process.env.RENDERING_WORKER_ID ??
	String(Number(values.port ?? DEFAULT_PORT));
const manualWorker = process.env.RENDERING_WORKER_ID !== undefined;
if (
	!manualWorker &&
	process.env.RENDERING_CLUSTER_CHILD !== "1" &&
	workers > 1
) {
	startCluster(workers, base);
	// Keep the supervisor alive while its children serve requests and restart.
	await new Promise<void>(() => {});
} else {
	process.env.RENDERING_WORKER_ID ??= `${base}-0`;
	await start();
}
