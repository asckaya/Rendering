import { parseArgs } from "node:util";
import { loadConfig } from "../../config.ts";
import { workspaceConfig } from "../../workspace-root.ts";
import { serve } from "./index.ts";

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

console.log(`listening ${server.url}`);
console.log(`token     ${server.token}`);
console.log("写操作需带 Authorization: Bearer <token>");

for (const signal of ["SIGINT", "SIGTERM"] as const) {
	process.on(signal, () => {
		void server.close().then(() => process.exit(0));
	});
}
