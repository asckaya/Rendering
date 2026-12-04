/**
 * A workflow owns the words that mean "change scope" or "repair" and the stage names they
 * select. The shared question service only applies the policy it is given.
 */
export interface AmendmentPolicy {
	readonly modifyActions: readonly string[];
	readonly repairActions: readonly string[];
	readonly scope: Readonly<Record<string, string>>;
	readonly fallback: readonly string[];
	readonly refine: readonly string[];
}
