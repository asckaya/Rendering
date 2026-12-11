/**
 * Jira issue creation.
 *
 * Uses `jira.js` (the maintained REST client, one dependency: zod) rather than hand-rolled HTTP,
 * and keeps the client behind a loader so a deployment without Jira never pays for it.
 * Cloud and Data Center differ in authentication, so the config says which one it is.
 */
export interface JiraConfig {
	readonly host: string;
	readonly deployment: "cloud" | "server";
	readonly projectKey: string;
	readonly issueType: string;
	readonly labels: readonly string[];
	readonly auth:
		| {
				readonly type: "basic";
				readonly email: string;
				readonly tokenEnv: string;
		  }
		| {
				readonly type: "basic";
				readonly username: string;
				readonly passwordEnv: string;
		  }
		| { readonly type: "bearer"; readonly tokenEnv: string };
}

export interface JiraIssue {
	readonly summary: string;
	readonly description: string;
}

export interface JiraCreated {
	readonly key: string;
	readonly url: string;
}

/** The slice of the client we use; lets tests substitute a fake without network. */
interface JiraClient {
	readonly issues: {
		createIssue(args: { fields: Record<string, unknown> }): Promise<{
			/** jira.js types this optional; both REST versions always send it. */
			readonly key?: string | undefined;
		}>;
	};
}

export type JiraClientLoader = (config: JiraConfig) => Promise<JiraClient>;

function requiredEnv(name: string): string {
	const value = process.env[name];
	if (value === undefined || value.trim().length === 0)
		throw new Error(`环境变量 ${name} 没有配置，无法创建 Jira 任务`);
	return value;
}

/** Build the real client. Imported lazily so startup never depends on jira.js being installed. */
const loadRealClient: JiraClientLoader = async (config) => {
	const jira = await import("jira.js");
	const auth = config.auth;

	if (config.deployment === "cloud") {
		if (auth.type === "basic" && "email" in auth) {
			return jira.createCloudClient({
				host: config.host,
				auth: {
					type: "basic",
					email: auth.email,
					apiToken: requiredEnv(auth.tokenEnv),
				},
			});
		}
		if (auth.type === "bearer")
			return jira.createCloudClient({
				host: config.host,
				auth: { type: "bearer", token: requiredEnv(auth.tokenEnv) },
			});
		throw new Error("Jira Cloud 不支持用户名密码登录，请用 email + API token");
	}

	// Data Center: personal access token first (Jira 11 disables basic auth by default).
	if (auth.type === "bearer")
		return jira.createServerClient({
			host: config.host,
			auth: { type: "bearer", token: requiredEnv(auth.tokenEnv) },
		});
	if (auth.type === "basic" && "username" in auth)
		return jira.createServerClient({
			host: config.host,
			auth: {
				type: "basic",
				username: auth.username,
				password: requiredEnv(auth.passwordEnv),
			},
		});
	throw new Error(
		"Jira Data Center 需要用 PAT 或本地账号，不支持邮箱 + API token",
	);
};

/**
 * Create one issue and return its key.
 *
 * Description stays plain text: Jira Cloud parses wiki markup on the v2 route and Data Center
 * never had rich text, so one payload works on both.
 */
export async function createJiraIssue(
	config: JiraConfig,
	issue: JiraIssue,
	load: JiraClientLoader = loadRealClient,
): Promise<JiraCreated> {
	const client = await load(config);
	const created = await client.issues.createIssue({
		fields: {
			project: { key: config.projectKey },
			summary: issue.summary,
			description: issue.description,
			issuetype: { name: config.issueType },
			...(config.labels.length === 0 ? {} : { labels: [...config.labels] }),
		},
	});
	const key = created.key;
	if (key === undefined) throw new Error("Jira 创建 issue 后没有返回 key");
	return { key, url: `${config.host.replace(/\/+$/u, "")}/browse/${key}` };
}
