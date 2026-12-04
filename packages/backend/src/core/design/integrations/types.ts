/**
 * Unified interface for external tool integrations.
 *
 * Figma / Penpot / OpenDesign and the UI-kit layer all collapse
 * into these contracts, so swapping a tool never changes orchestration.
 */

/** Design-source provider: reads an external design file into our DesignSource. */
export interface DesignProvider {
	readonly id: string;
	readonly title: string;
	/** Reads are implemented; this says nothing about credentials or connectivity. */
	readonly available: boolean;
	readonly unavailableReason?: string;
	/** Credential name this provider needs (read from auth/config, not env). */
	readonly credentials: readonly string[];
	/** Read one design file. Throws with a clear reason when something is missing. */
	fetch(input: DesignFetchInput): Promise<DesignPayload>;
}

export interface DesignFetchInput {
	/** File key / URL / local path; the provider decides what it means. */
	readonly ref: string;
	/** API base URL (self-hosted Penpot / OpenDesign). */
	readonly baseUrl?: string;
	readonly token?: string;
	readonly signal?: AbortSignal;
}

/** Normalised payload: colours, type, layout, components. */
export interface DesignPayload {
	readonly colors: Readonly<Record<string, string>>;
	readonly fonts: Readonly<Record<string, string>>;
	readonly components: readonly string[];
	readonly meta: Readonly<Record<string, string>>;
}

/** UI-kit adapter: tells the implementation stage which components to use, how to wire them and what to respect. */
export interface UiKit {
	readonly id: string;
	readonly title: string;
	/** Applicable delivery targets, e.g. ['react-vite']. */
	readonly targets: readonly string[];
	/** Dependency declarations written into the generated package.json. */
	readonly dependencies: Readonly<Record<string, string>>;
	/** Global styles or entry code to inject. */
	readonly bootstrap?: string;
	/** Source components to seed before implementation. */
	readonly files?: Readonly<Record<string, string>>;
	/** Vite plugins and their imports, for targets that use Vite. */
	readonly vite?: {
		readonly imports?: readonly string[];
		readonly plugins: readonly string[];
	};
	/** Initial contents of the project stylesheet. */
	readonly styles?: string;
	/** Constraints for the implementation stage (they go into the prompt). */
	readonly guidance: readonly string[];
}
