/** Browser-safe shapes for the skill library and its HTTP routes. */

export interface LibraryInstalledSkill {
	readonly name: string;
	readonly description: string;
	readonly path: string;
	readonly source?: string;
	readonly origin: "builtin" | "marketplace" | "local";
	readonly removable: boolean;
	readonly removeBlockedReason?: string;
	readonly referencedBy: readonly {
		readonly id: string;
		readonly label: string;
	}[];
}

export interface LibrarySearchSkill {
	readonly name: string;
	readonly slug: string;
	readonly source: string;
	readonly installs: number;
	readonly url: string;
}

export interface LibraryResolvedSource {
	readonly sourceId: string;
	readonly source: string;
	readonly type: string;
	readonly url?: string;
	readonly commit?: string;
	readonly expiresAt: number;
	readonly skills: readonly {
		readonly name: string;
		readonly description: string;
		readonly path: string;
		/** Raw SKILL.md for review, never evaluated or executed. */
		readonly readme: string;
		readonly conflict?: string;
	}[];
	readonly duplicates: readonly {
		readonly name: string;
		readonly paths: readonly string[];
	}[];
}

export interface LibraryInstallRequest {
	readonly sourceId: string;
	readonly names: readonly string[];
}

export interface LibraryRemoveRequest {
	readonly name: string;
}

export interface LibraryListResponse {
	readonly skills: readonly LibraryInstalledSkill[];
}

export interface LibrarySearchResponse {
	readonly query: string;
	readonly skills: readonly LibrarySearchSkill[];
}

export interface LibraryInstallResponse extends LibraryListResponse {
	readonly installed: readonly string[];
}

export interface LibraryRemoveResponse extends LibraryListResponse {
	readonly removed: readonly string[];
}

export interface SkillLibraryService {
	evolve(
		action: string,
		input?: unknown,
		signal?: AbortSignal,
	): Promise<unknown>;
	list(): Promise<LibraryListResponse>;
	search(query: string): Promise<LibrarySearchResponse>;
	resolve(source: string): Promise<LibraryResolvedSource>;
	install(request: unknown): Promise<LibraryInstallResponse>;
	remove(request: unknown): Promise<LibraryRemoveResponse>;
	close(): Promise<void>;
}
