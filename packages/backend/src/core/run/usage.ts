/** Token and cost accounting reported for one model call or aggregated over a run. */
export interface TokenCost {
	readonly input: number;
	readonly output: number;
	readonly cacheRead: number;
	readonly cacheWrite: number;
	readonly total: number;
	/** True only when the provider reported the billed total itself. */
	readonly providerReported: boolean;
}

export interface TokenUsage {
	/** Non-cached prompt tokens. */
	readonly input: number;
	/** Completion tokens, including reasoning and image tokens when reported. */
	readonly output: number;
	readonly cacheRead: number;
	readonly cacheWrite: number;
	/** Cache writes with 1h retention (Anthropic split); 0 when not reported. */
	readonly cacheWrite1h: number;
	/** Reasoning tokens, a subset of `output`; 0 when not reported. */
	readonly reasoning: number;
	/** Image output tokens, a subset of `output`; 0 when not reported. */
	readonly imageOutput: number;
	readonly totalTokens: number;
	/** Absent when neither the provider nor configured pricing gave a real figure. */
	readonly cost?: TokenCost;
}

export interface RunUsage extends TokenUsage {
	/** Model calls recorded for the run. */
	readonly calls: number;
}

interface ProviderCost {
	readonly input: number;
	readonly output: number;
	readonly cacheRead: number;
	readonly cacheWrite: number;
	readonly total: number;
	readonly totalFromProvider?: boolean;
}

/** Provider-side usage counters; optional splits stay absent for providers that do not report them. */
export interface ProviderUsage {
	readonly input: number;
	readonly output: number;
	readonly cacheRead: number;
	readonly cacheWrite: number;
	readonly cacheWrite1h?: number;
	readonly reasoning?: number;
	readonly imageOutput?: number;
	readonly totalTokens: number;
	readonly cost: ProviderCost;
}

/** Convert a provider `Usage` object into the product's accounting shape. */
export function normalizeUsage(raw: ProviderUsage): TokenUsage {
	const providerReported = raw.cost.totalFromProvider === true;
	// A zero total without provider attribution means pricing was unknown, not free.
	const cost: TokenCost | undefined =
		raw.cost.total <= 0 && !providerReported
			? undefined
			: {
					input: raw.cost.input,
					output: raw.cost.output,
					cacheRead: raw.cost.cacheRead,
					cacheWrite: raw.cost.cacheWrite,
					total: raw.cost.total,
					providerReported,
				};
	return {
		input: raw.input,
		output: raw.output,
		cacheRead: raw.cacheRead,
		cacheWrite: raw.cacheWrite,
		cacheWrite1h: raw.cacheWrite1h ?? 0,
		reasoning: raw.reasoning ?? 0,
		imageOutput: raw.imageOutput ?? 0,
		totalTokens: raw.totalTokens,
		...(cost === undefined ? {} : { cost }),
	};
}

/**
 * Sum usage across calls. Cost stays known only while every call reported one, so a
 * missing price can never make the aggregate look cheaper than it was.
 */
export function addUsage(
	total: TokenUsage | undefined,
	next: TokenUsage,
): TokenUsage {
	const cost =
		next.cost === undefined
			? undefined
			: total?.cost === undefined
				? { ...next.cost }
				: {
						input: total.cost.input + next.cost.input,
						output: total.cost.output + next.cost.output,
						cacheRead: total.cost.cacheRead + next.cost.cacheRead,
						cacheWrite: total.cost.cacheWrite + next.cost.cacheWrite,
						total: total.cost.total + next.cost.total,
						providerReported:
							total.cost.providerReported && next.cost.providerReported,
					};
	return {
		input: (total?.input ?? 0) + next.input,
		output: (total?.output ?? 0) + next.output,
		cacheRead: (total?.cacheRead ?? 0) + next.cacheRead,
		cacheWrite: (total?.cacheWrite ?? 0) + next.cacheWrite,
		cacheWrite1h: (total?.cacheWrite1h ?? 0) + next.cacheWrite1h,
		reasoning: (total?.reasoning ?? 0) + next.reasoning,
		imageOutput: (total?.imageOutput ?? 0) + next.imageOutput,
		totalTokens: (total?.totalTokens ?? 0) + next.totalTokens,
		...(cost === undefined ? {} : { cost }),
	};
}

export function addRunUsage(
	total: RunUsage | undefined,
	next: TokenUsage,
): RunUsage {
	const summed = addUsage(
		total === undefined || total.calls === 0 ? undefined : total,
		next,
	);
	return { ...summed, calls: (total?.calls ?? 0) + 1 };
}
