/** Browser-safe shapes for the design knowledge base. Storage and permissions stay in the service. */

export const KNOWLEDGE_KINDS = [
	"clause",
	"component",
	"example",
	"general",
] as const;
export type KnowledgeKind = (typeof KNOWLEDGE_KINDS)[number];

export type KnowledgeVersionStatus = "draft" | "published" | "superseded";

export interface KnowledgeEntry {
	readonly id: string;
	readonly code: string;
	readonly title: string;
	readonly kind: KnowledgeKind;
	readonly content: string;
	readonly sourcePage?: number;
	readonly metadata: Readonly<Record<string, unknown>>;
}

export interface KnowledgeVersionSummary {
	readonly id: string;
	readonly version: number;
	readonly status: KnowledgeVersionStatus;
	readonly originalName: string;
	readonly sourceType: string;
	readonly contentHash: string;
	readonly note?: string;
	readonly createdBy: string;
	readonly createdAt: number;
	readonly publishedAt?: number;
	readonly entries: number;
}

export interface KnowledgeSourceSummary {
	readonly id: string;
	readonly title: string;
	readonly project: string | null;
	readonly createdBy: string;
	readonly createdAt: number;
	readonly updatedAt: number;
	readonly versions: readonly KnowledgeVersionSummary[];
	readonly publishedVersion?: KnowledgeVersionSummary;
	readonly latestVersion?: KnowledgeVersionSummary;
}

export interface KnowledgeSourceDetail extends KnowledgeSourceSummary {
	/** Version whose entries are listed below: the requested one, else latest published, else latest. */
	readonly selectedVersionId?: string;
	readonly entries: readonly KnowledgeEntry[];
}

export interface KnowledgeSearchRequest {
	readonly query: string;
	readonly kind?: KnowledgeKind;
	readonly limit?: number;
}

export interface KnowledgeSearchHit {
	readonly entryId: string;
	readonly sourceId: string;
	readonly versionId: string;
	readonly code: string;
	readonly title: string;
	readonly kind: KnowledgeKind;
	readonly content: string;
	readonly sourcePage?: number;
	readonly metadata: Readonly<Record<string, unknown>>;
	readonly sourceTitle: string;
	readonly version: number;
	readonly project: string | null;
}

export interface KnowledgeSearchResult {
	readonly query: string;
	readonly hits: readonly KnowledgeSearchHit[];
}

/** Frozen published knowledge versions captured when a run starts; resumed runs keep the same snapshot. */
export interface KnowledgeSnapshotRecord {
	readonly createdAt: number;
	readonly versionIds: readonly string[];
}

/** The per-run, read-only retrieval seam injected into agents as the `knowledge_search` tool. */
export interface KnowledgeQuery {
	search(request: KnowledgeSearchRequest): Promise<KnowledgeSearchResult>;
}
