/**
 * Generic webhook delivery.
 *
 * MUC (and any other internal messenger) has no public SDK, so the contract is a plain JSON POST
 * with an optional bearer token. The token is read from the environment at send time and never
 * written into the policy file or a log.
 */
export interface WebhookConfig {
	readonly url: string;
	readonly tokenEnv?: string | undefined;
}

export interface WebhookResult {
	readonly status: number;
	readonly detail: string;
}

export async function postWebhook(
	config: WebhookConfig,
	payload: unknown,
	fetchImpl: typeof fetch = fetch,
): Promise<WebhookResult> {
	const token =
		config.tokenEnv === undefined ? undefined : process.env[config.tokenEnv];
	if (config.tokenEnv !== undefined && (token === undefined || token === ""))
		throw new Error(`环境变量 ${config.tokenEnv} 没有配置，无法推送提醒`);

	const response = await fetchImpl(config.url, {
		method: "POST",
		headers: {
			"content-type": "application/json; charset=utf-8",
			...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
		},
		body: JSON.stringify(payload),
		signal: AbortSignal.timeout(10_000),
	});

	if (!response.ok)
		throw new Error(`Webhook 返回 ${response.status} ${response.statusText}`);
	return {
		status: response.status,
		detail: `已推送（HTTP ${response.status}）`,
	};
}
