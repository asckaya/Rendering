import { join } from "node:path";
import { parseArgs } from "node:util";
import { loadConfig } from "../../config";
import { createLogger } from "../../utils/log";
import { workspaceConfig } from "../../workspace-root";
import { serve } from "./index";

const log = createLogger("server");

const { values } = parseArgs({
	allowPositionals: false,
	options: {
		port: { type: "string" },
		host: { type: "string" },
		config: { type: "string" },
	},
});

const config = await loadConfig({
	...workspaceConfig(values.config),
});

const server = await serve({
	config,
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
