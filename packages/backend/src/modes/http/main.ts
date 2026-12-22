import { stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { loadConfig } from "../../config.ts";
import { offlineMode } from "../../utils/env.ts";
import { createLogger } from "../../utils/log.ts";
import { workspaceConfig } from "../../workspace-root.ts";
import { startCluster, workerCount } from "./cluster.ts";
import { DEFAULT_PORT, serve } from "./index.ts";

const log = createLogger("server");

// Intranet mode must not let pi probe pi.dev, fetch package tools from GitHub or send telemetry.
// Set these before the lazy pi import; an operator's explicit value always wins.
if (offlineMode()) {
	process.env.PI_OFFLINE ??= "1";
	process.env.PI_SKIP_VERSION_CHECK ??= "1";
	process.env.DISABLE_TELEMETRY ??= "1";
	process.env.DO_NOT_TRACK ??= "1";
}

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
	const host = values.host ?? "127.0.0.1";
	if (
		!["127.0.0.1", "::1", "localhost"].includes(host) &&
		!process.env.RENDERING_ADMIN_TOKEN?.trim() &&
		!process.env.RENDERING_SSO_HEADER?.trim()
	)
		log.warn(
			"non-loopback host without RENDERING_ADMIN_TOKEN or SSO: set an admin token before exposing the service",
			{ host },
		);
	const config = await loadConfig({
		...workspaceConfig(values.config),
		cwd: root,
		root,
	});

	// Host the built renderer when it exists: one process is the whole web deployment.
	const rendererDir = join(config.rootDir, "apps/web/dist");
	const server = await serve({
		config,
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

const requested =
	values.workers === undefined ? undefined : Number(values.workers);
const requestedWorkers = workerCount(requested);
// Sharing one port across processes relies on Linux SO_REUSEPORT; other platforms run one worker.
const workers =
	process.platform === "linux"
		? requestedWorkers
		: Math.min(1, requestedWorkers);
if (workers !== requestedWorkers)
	log.warn("multiple workers require Linux SO_REUSEPORT; starting one worker", {
		requested: requestedWorkers,
	});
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
