import { stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { loadConfig } from "../../config.ts";
import { createLogger } from "../../utils/log.ts";
import { workspaceConfig } from "../../workspace-root.ts";
import { serve } from "./index.ts";

const log = createLogger("server");

const { values } = parseArgs({
	allowPositionals: false,
	options: {
		port: { type: "string" },
		host: { type: "string" },
		config: { type: "string" },
		root: { type: "string" },
	},
});

// A built server cannot infer the workspace from its own module path, so the caller names it.
const root = resolve(values.root ?? process.cwd());
const config = await loadConfig({
	...workspaceConfig(values.config),
	cwd: root,
	root,
});

// Host the built renderer when it exists: one process is the whole web deployment.
const rendererDir = join(config.rootDir, "apps/desktop/dist");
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
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
	process.on(signal, () => {
		log.info("stopping", { signal });
		void server.close().then(() => process.exit(0));
	});
}
