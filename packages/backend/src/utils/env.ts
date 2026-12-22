/** Small, strict environment switches shared by the HTTP entry and services. */
function envFlag(
	name: string,
	env: NodeJS.ProcessEnv = process.env,
): boolean | undefined {
	const raw = env[name]?.trim().toLowerCase();
	if (raw === undefined || raw.length === 0) return undefined;
	if (["1", "true", "yes", "on"].includes(raw)) return true;
	if (["0", "false", "no", "off"].includes(raw)) return false;
	return undefined;
}

/** Intranet mode: no skill market or GitHub lookups; preinstalled assets only. */
export function offlineMode(env: NodeJS.ProcessEnv = process.env): boolean {
	return envFlag("RENDERING_OFFLINE", env) === true;
}

/** React/Vue prototype builds need an extra Node/pnpm environment and are off by default offline. */
export function buildTargetsAllowed(
	env: NodeJS.ProcessEnv = process.env,
): boolean {
	return envFlag("RENDERING_ALLOW_BUILD_TARGETS", env) === true;
}
