import { resolve } from "node:path";
import { stdin, stdout } from "node:process";
import { createInterface } from "node:readline/promises";
import {
	authPath,
	hasCredential,
	setCredential,
} from "../../core/infra/auth-storage.ts";
import { workspaceRoot } from "../../workspace-root.ts";

/**
 * Write provider credentials into auth.json (the same store pi uses).
 *
 *   pnpm auth:set llab
 */
const agentDir = resolve(
	workspaceRoot(),
	process.env.RENDERING_AGENT_DIR ?? ".pi/agent",
);

const rl = createInterface({ input: stdin, output: stdout });
const provider = process.argv[2] ?? (await rl.question("provider: ")).trim();

if (provider.length === 0) {
	console.error("缺少 provider 名称");
	process.exit(1);
}

const key =
	process.argv[3] ?? (await rl.question(`api key for ${provider}: `)).trim();
rl.close();

if (key.length === 0) {
	console.error("缺少 api key");
	process.exit(1);
}

setCredential(agentDir, provider, key);
console.log(
	`✓ ${provider} → ${authPath(agentDir)}${hasCredential(agentDir, provider) ? "" : "（写入失败）"}`,
);
