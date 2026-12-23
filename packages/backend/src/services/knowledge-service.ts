import { createHash, randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Pool } from "pg";
import { z } from "zod";
import {
	type KnowledgeEmbedder,
	vectorLiteral,
} from "../core/knowledge/embedding.ts";
import {
	KnowledgeParseError,
	parseKnowledgeDocument,
} from "../core/knowledge/parse.ts";
import { rrfMerge } from "../core/knowledge/rrf.ts";
import {
	knowledgeQueryTokens,
	knowledgeTokens,
} from "../core/knowledge/tokenize.ts";
import {
	KNOWLEDGE_KINDS,
	type KnowledgeEntry,
	type KnowledgeKind,
	type KnowledgeQuery,
	type KnowledgeSearchHit,
	type KnowledgeSearchRequest,
	type KnowledgeSearchResult,
	type KnowledgeSnapshotRecord,
	type KnowledgeSourceDetail,
	type KnowledgeSourceSummary,
	type KnowledgeVersionStatus,
	type KnowledgeVersionSummary,
} from "../core/knowledge/types.ts";
import { slugify } from "../core/run/project.ts";
import { statePaths } from "../core/run/state-paths.ts";

export class KnowledgeError extends Error {
	readonly status: number;
	readonly code: string;

	constructor(
		status: number,
		code: string,
		message: string,
		options?: ErrorOptions,
	) {
		super(message, options);
		this.name = "KnowledgeError";
		this.status = status;
		this.code = code;
	}
}

interface ImportKnowledgeInput {
	readonly title?: string;
	readonly name: string;
	readonly bytes: Uint8Array;
	readonly project?: string | null;
	/** Import a new version into an existing source instead of creating a source. */
	readonly sourceId?: string;
	readonly note?: string;
	readonly publish?: boolean;
	readonly createdBy: string;
}

interface KnowledgeSearchInput extends KnowledgeSearchRequest {
	/** When present, only global sources and this project's sources are searched. */
	readonly project?: string | null;
	/** Frozen version ids from a run snapshot; bypasses "currently published" lookup. */
	readonly versionIds?: readonly string[];
}

export interface KnowledgeService {
	readonly databaseUrl: string;
	list(): Promise<readonly KnowledgeSourceSummary[]>;
	source(
		id: string,
		versionId?: string,
	): Promise<KnowledgeSourceDetail | undefined>;
	importDocument(input: ImportKnowledgeInput): Promise<KnowledgeSourceDetail>;
	publish(versionId: string): Promise<KnowledgeSourceDetail>;
	search(input: KnowledgeSearchInput): Promise<KnowledgeSearchResult>;
	snapshot(project: string | null): Promise<KnowledgeSnapshotRecord>;
	query(
		snapshot: KnowledgeSnapshotRecord,
		project: string | null,
	): KnowledgeQuery;
	close(): Promise<void>;
}

const SCHEMA = `
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS knowledge_sources (
  id         TEXT PRIMARY KEY,
  title      TEXT NOT NULL,
  project    TEXT,
  created_by TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS knowledge_versions (
  id            TEXT PRIMARY KEY,
  source_id     TEXT NOT NULL REFERENCES knowledge_sources(id) ON DELETE CASCADE,
  version       INTEGER NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('draft', 'published', 'superseded')),
  original_name TEXT NOT NULL,
  source_type   TEXT NOT NULL,
  content_hash  TEXT NOT NULL,
  stored_path   TEXT NOT NULL,
  note          TEXT,
  created_by    TEXT NOT NULL,
  created_at    BIGINT NOT NULL,
  published_at  BIGINT,
  UNIQUE (source_id, version)
);

CREATE TABLE IF NOT EXISTS knowledge_entries (
  id              TEXT PRIMARY KEY,
  version_id      TEXT NOT NULL REFERENCES knowledge_versions(id) ON DELETE CASCADE,
  entry_key       TEXT NOT NULL,
  title           TEXT NOT NULL,
  kind            TEXT NOT NULL CHECK (kind IN ('clause', 'component', 'example', 'general')),
  content         TEXT NOT NULL,
  source_page     INTEGER,
  metadata        JSONB NOT NULL DEFAULT '{}'::jsonb,
  search_text     TEXT NOT NULL,
  embedding       vector,
  embedding_model TEXT,
  search_vector   TSVECTOR GENERATED ALWAYS AS (to_tsvector('simple'::regconfig, search_text)) STORED,
  UNIQUE (version_id, entry_key)
);

CREATE INDEX IF NOT EXISTS knowledge_versions_source_idx ON knowledge_versions(source_id, version DESC);
CREATE INDEX IF NOT EXISTS knowledge_entries_version_idx ON knowledge_entries(version_id);
CREATE INDEX IF NOT EXISTS knowledge_entries_key_idx ON knowledge_entries(entry_key);
CREATE INDEX IF NOT EXISTS knowledge_entries_search_idx ON knowledge_entries USING GIN (search_vector);
`;

const timestamp = z.coerce.number().int();
const sourceRowSchema = z.object({
	id: z.string(),
	title: z.string(),
	project: z.string().nullable(),
	created_by: z.string(),
	created_at: timestamp,
	updated_at: timestamp,
});
type SourceRow = z.infer<typeof sourceRowSchema>;

const versionRowSchema = z.object({
	id: z.string(),
	source_id: z.string(),
	version: z.number(),
	status: z.enum(["draft", "published", "superseded"]),
	original_name: z.string(),
	source_type: z.string(),
	content_hash: z.string(),
	stored_path: z.string(),
	note: z.string().nullable(),
	created_by: z.string(),
	created_at: timestamp,
	published_at: timestamp.nullable(),
	entries: z.number().optional(),
});
type VersionRow = z.infer<typeof versionRowSchema>;

const entryRowSchema = z.object({
	id: z.string(),
	version_id: z.string(),
	entry_key: z.string(),
	title: z.string(),
	kind: z.enum(["clause", "component", "example", "general"]),
	content: z.string(),
	source_page: z.number().nullable(),
	metadata: z.record(z.string(), z.unknown()),
});
type EntryRow = z.infer<typeof entryRowSchema>;

const hitRowSchema = z.object({
	id: z.string(),
	entry_key: z.string(),
	title: z.string(),
	kind: z.enum(["clause", "component", "example", "general"]),
	content: z.string(),
	source_page: z.number().nullable(),
	metadata: z.record(z.string(), z.unknown()),
	version_id: z.string(),
	version: z.number(),
	source_id: z.string(),
	source_title: z.string(),
	project: z.string().nullable(),
});

function normalizeProject(project: string | null | undefined): string | null {
	const trimmed = project?.trim();
	if (!trimmed) return null;
	return slugify(trimmed);
}

function safeFileName(name: string): string {
	const cleaned = name
		.normalize("NFKC")
		.replace(/[^\p{Letter}\p{Number}._-]+/gu, "_")
		.replace(/^\.+/u, "")
		.slice(-120);
	return cleaned.length > 0 && cleaned !== "." && cleaned !== ".."
		? cleaned
		: "document";
}

function versionSummary(row: VersionRow): KnowledgeVersionSummary {
	return {
		id: row.id,
		version: row.version,
		status: row.status as KnowledgeVersionStatus,
		originalName: row.original_name,
		sourceType: row.source_type,
		contentHash: row.content_hash,
		...(row.note === null ? {} : { note: row.note }),
		createdBy: row.created_by,
		createdAt: row.created_at,
		...(row.published_at === null ? {} : { publishedAt: row.published_at }),
		entries: row.entries ?? 0,
	};
}

function entryFromRow(row: EntryRow): KnowledgeEntry {
	return {
		id: row.id,
		code: row.entry_key,
		title: row.title,
		kind: row.kind as KnowledgeKind,
		content: row.content,
		...(row.source_page === null ? {} : { sourcePage: row.source_page }),
		metadata: row.metadata,
	};
}

function hitFromRow(row: z.infer<typeof hitRowSchema>): KnowledgeSearchHit {
	return {
		entryId: row.id,
		sourceId: row.source_id,
		versionId: row.version_id,
		code: row.entry_key,
		title: row.title,
		kind: row.kind as KnowledgeKind,
		content: row.content,
		...(row.source_page === null ? {} : { sourcePage: row.source_page }),
		metadata: row.metadata,
		sourceTitle: row.source_title,
		version: row.version,
		project: row.project,
	};
}

function escapeLike(value: string): string {
	return value.replace(/[\\%_]/gu, (char) => `\\${char}`);
}

function tsQuery(tokens: readonly string[]): string {
	return tokens.map((token) => `'${token.replaceAll("'", "''")}'`).join(" | ");
}

/**
 * Versioned, citable design knowledge base on PostgreSQL + pgvector.
 *
 * Relations and full-text (GIN) search are the baseline. When an embedding provider is
 * configured, imports store vectors and searches merge keyword + cosine rankings via RRF.
 */
export async function createKnowledgeService(options: {
	readonly rootDir: string;
	readonly databaseUrl: string;
	readonly embedder?: KnowledgeEmbedder;
}): Promise<KnowledgeService> {
	const paths = statePaths(options.rootDir);
	const pool = new Pool({ connectionString: options.databaseUrl, max: 4 });
	const setup = await pool.connect();
	try {
		await setup.query(SCHEMA);
	} finally {
		setup.release();
	}
	const embedder = options.embedder;
	const embeddingModel = embedder?.model ?? null;

	async function versionsFor(
		sourceId: string,
	): Promise<KnowledgeVersionSummary[]> {
		const result = await pool.query(
			`SELECT v.*, (SELECT COUNT(*)::int FROM knowledge_entries e WHERE e.version_id = v.id) AS entries
			 FROM knowledge_versions v WHERE v.source_id = $1 ORDER BY v.version DESC`,
			[sourceId],
		);
		return versionRowSchema.array().parse(result.rows).map(versionSummary);
	}

	async function summarize(row: SourceRow): Promise<KnowledgeSourceSummary> {
		const versions = await versionsFor(row.id);
		const publishedVersion = versions.find(
			(version) => version.status === "published",
		);
		const latestVersion = versions[0];
		return {
			id: row.id,
			title: row.title,
			project: row.project,
			createdBy: row.created_by,
			createdAt: row.created_at,
			updatedAt: row.updated_at,
			versions,
			...(publishedVersion === undefined ? {} : { publishedVersion }),
			...(latestVersion === undefined ? {} : { latestVersion }),
		};
	}

	async function detail(
		sourceId: string,
		versionId?: string,
	): Promise<KnowledgeSourceDetail | undefined> {
		const rawSource = await pool.query(
			"SELECT * FROM knowledge_sources WHERE id = $1",
			[sourceId],
		);
		if (rawSource.rows.length === 0) return undefined;
		const row = sourceRowSchema.parse(rawSource.rows[0]);
		const summary = await summarize(row);
		const selected =
			versionId === undefined
				? (summary.publishedVersion ?? summary.latestVersion)
				: summary.versions.find((version) => version.id === versionId);
		if (versionId !== undefined && selected === undefined)
			throw new KnowledgeError(404, "VERSION_NOT_FOUND", "知识库版本不存在");
		const entries =
			selected === undefined
				? []
				: entryRowSchema
						.array()
						.parse(
							(
								await pool.query(
									"SELECT * FROM knowledge_entries WHERE version_id = $1 ORDER BY entry_key",
									[selected.id],
								)
							).rows,
						)
						.map(entryFromRow);
		return {
			...summary,
			...(selected === undefined ? {} : { selectedVersionId: selected.id }),
			entries,
		};
	}

	const hitColumns = `e.id, e.entry_key, e.title, e.kind, e.content, e.source_page, e.metadata,
		v.id AS version_id, v.version, v.source_id, s.title AS source_title, s.project`;

	function whereFilters(
		input: {
			readonly versionIds?: readonly string[];
			readonly project?: string | null;
			readonly kind?: KnowledgeKind;
		},
		offset: number,
	) {
		const clauses: string[] = [];
		const params: unknown[] = [];
		const add = (value: unknown): string => {
			params.push(value);
			return `$${offset + params.length}`;
		};
		if (input.versionIds !== undefined) {
			if (input.versionIds.length === 0)
				return { sql: " AND FALSE", params, empty: true };
			const placeholders = input.versionIds.map((id) => add(id));
			clauses.push(`e.version_id IN (${placeholders.join(", ")})`);
		} else {
			clauses.push("v.status = 'published'");
			if (input.project !== undefined && input.project !== null) {
				clauses.push(
					`(s.project IS NULL OR s.project = ${add(input.project)})`,
				);
			}
		}
		if (input.kind !== undefined) clauses.push(`e.kind = ${add(input.kind)}`);
		return { sql: ` AND ${clauses.join(" AND ")}`, params, empty: false };
	}

	async function keywordSearch(
		input: KnowledgeSearchInput,
		limit: number,
	): Promise<KnowledgeSearchHit[]> {
		const filters = whereFilters(input, 0);
		if (filters.empty) return [];
		const query = input.query.trim();
		const tokens = knowledgeQueryTokens(query);
		const needsSubstring =
			tokens.length === 0 ||
			tokens.some(
				(token) => [...token].length === 1 && /\p{Script=Han}/u.test(token),
			);
		if (!needsSubstring) {
			const tsFilters = whereFilters(input, 2);
			const params: unknown[] = [tsQuery(tokens), query, ...tsFilters.params];
			const limitIndex = params.push(limit);
			const result = await pool.query(
				`SELECT ${hitColumns},
				        ts_rank(e.search_vector, q.query) AS rank
				 FROM knowledge_entries e
				 JOIN knowledge_versions v ON v.id = e.version_id
				 JOIN knowledge_sources s ON s.id = v.source_id
				 CROSS JOIN (SELECT to_tsquery('simple'::regconfig, $1) AS query) q
				 WHERE e.search_vector @@ q.query${tsFilters.sql}
				 ORDER BY (lower(e.entry_key) = lower($2)) DESC, rank DESC, v.version DESC, e.entry_key ASC
				 LIMIT $${limitIndex}`,
				params,
			);
			if (result.rows.length > 0)
				return hitRowSchema.array().parse(result.rows).map(hitFromRow);
		}
		const like = `%${escapeLike(query)}%`;
		const likeFilters = whereFilters(input, 3);
		const params: unknown[] = [like, like, like, ...likeFilters.params];
		const exactIndex = params.push(query);
		const titleLikeIndex = params.push(like);
		const limitIndex = params.push(limit);
		const result = await pool.query(
			`SELECT ${hitColumns}
			 FROM knowledge_entries e
			 JOIN knowledge_versions v ON v.id = e.version_id
			 JOIN knowledge_sources s ON s.id = v.source_id
			 WHERE (e.entry_key ILIKE $1 ESCAPE '\\' OR e.title ILIKE $2 ESCAPE '\\' OR e.content ILIKE $3 ESCAPE '\\')${likeFilters.sql}
			 ORDER BY CASE
			   WHEN lower(e.entry_key) = lower($${exactIndex}) THEN 0
			   WHEN e.title ILIKE $${titleLikeIndex} ESCAPE '\\' THEN 1
			   ELSE 2
			 END, v.version DESC, e.entry_key ASC
			 LIMIT $${limitIndex}`,
			params,
		);
		return hitRowSchema.array().parse(result.rows).map(hitFromRow);
	}

	async function vectorSearch(
		input: KnowledgeSearchInput,
		limit: number,
	): Promise<KnowledgeSearchHit[]> {
		if (!embedder || embeddingModel === null) return [];
		const filters = whereFilters(input, 2);
		if (filters.empty) return [];
		const [vector] = await embedder.embed([input.query.trim()], "query");
		if (!vector)
			throw new KnowledgeError(
				502,
				"EMBEDDING_FAILED",
				"Embedding 服务没有返回查询向量",
			);
		const params: unknown[] = [
			vectorLiteral(vector),
			embeddingModel,
			...filters.params,
		];
		const limitIndex = params.push(limit);
		const result = await pool.query(
			`SELECT ${hitColumns}
			 FROM knowledge_entries e
			 JOIN knowledge_versions v ON v.id = e.version_id
			 JOIN knowledge_sources s ON s.id = v.source_id
			 WHERE e.embedding IS NOT NULL
			   AND e.embedding_model = $2${filters.sql}
			 ORDER BY e.embedding <=> $1::vector ASC, v.version DESC
			 LIMIT $${limitIndex}`,
			params,
		);
		return hitRowSchema.array().parse(result.rows).map(hitFromRow);
	}

	const service: KnowledgeService = {
		databaseUrl: options.databaseUrl,
		async list() {
			const result = await pool.query(
				"SELECT * FROM knowledge_sources ORDER BY updated_at DESC, created_at DESC",
			);
			const rows = sourceRowSchema.array().parse(result.rows);
			return Promise.all(rows.map(summarize));
		},
		source(sourceId, versionId) {
			return detail(sourceId, versionId);
		},
		async importDocument(input) {
			const originalName =
				input.name.replaceAll("\\", "/").split("/").at(-1)?.trim() ?? "";
			if (originalName.length === 0 || originalName.length > 200)
				throw new KnowledgeError(
					400,
					"INVALID_NAME",
					"文件名不能为空且不能超过 200 个字符",
				);
			const note = input.note?.trim();
			if (note !== undefined && note.length > 500)
				throw new KnowledgeError(
					400,
					"INVALID_NOTE",
					"版本说明不能超过 500 个字符",
				);
			let parsed: Awaited<ReturnType<typeof parseKnowledgeDocument>>;
			try {
				parsed = await parseKnowledgeDocument(originalName, input.bytes);
			} catch (error) {
				if (error instanceof KnowledgeParseError)
					throw new KnowledgeError(400, "INVALID_DOCUMENT", error.message);
				throw error;
			}
			const now = Date.now();
			const sourceId = input.sourceId ?? randomUUID();
			const existingResult =
				input.sourceId === undefined
					? undefined
					: await pool.query("SELECT * FROM knowledge_sources WHERE id = $1", [
							input.sourceId,
						]);
			if (existingResult !== undefined && existingResult.rows.length === 0)
				throw new KnowledgeError(404, "SOURCE_NOT_FOUND", "知识源不存在");
			const existing =
				existingResult === undefined
					? undefined
					: sourceRowSchema.parse(existingResult.rows[0]);
			const extensionIndex = originalName.lastIndexOf(".");
			const stem =
				extensionIndex > 0
					? originalName.slice(0, extensionIndex)
					: originalName;
			const title =
				input.title?.trim() ||
				existing?.title ||
				parsed.title?.trim() ||
				stem ||
				originalName;
			if (title.length > 200)
				throw new KnowledgeError(
					400,
					"INVALID_TITLE",
					"知识文档标题不能超过 200 个字符",
				);
			const project = existing
				? existing.project
				: normalizeProject(input.project);
			const versionId = randomUUID();
			const relativePath = join(
				"files",
				sourceId,
				`${versionId}-${safeFileName(originalName)}`,
			);
			const absolutePath = join(paths.knowledge, relativePath);
			await mkdir(join(paths.knowledge, "files", sourceId), {
				recursive: true,
				mode: 0o700,
			});
			await writeFile(absolutePath, input.bytes, { mode: 0o600 });
			const contentHash = createHash("sha256")
				.update(input.bytes)
				.digest("hex");
			let vectors: readonly (readonly number[])[] | undefined;
			if (embedder) {
				try {
					vectors = await embedder.embed(
						parsed.entries.map(
							(entry) => `${entry.code} ${entry.title}\n${entry.content}`,
						),
						"document",
					);
				} catch (error) {
					await rm(absolutePath, { force: true });
					throw new KnowledgeError(
						502,
						"EMBEDDING_FAILED",
						`生成向量失败：${error instanceof Error ? error.message : String(error)}`,
						{ cause: error },
					);
				}
				if (vectors.length !== parsed.entries.length) {
					await rm(absolutePath, { force: true });
					throw new KnowledgeError(
						502,
						"EMBEDDING_FAILED",
						"Embedding 服务返回的向量数量与条目数量不匹配",
					);
				}
			}
			const publish = input.publish === true;
			const client = await pool.connect();
			try {
				await client.query("BEGIN");
				let nextVersion = 1;
				if (existing === undefined) {
					await client.query(
						"INSERT INTO knowledge_sources(id, title, project, created_by, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6)",
						[sourceId, title, project, input.createdBy, now, now],
					);
				} else {
					const locked = await client.query(
						"SELECT * FROM knowledge_sources WHERE id = $1 FOR UPDATE",
						[sourceId],
					);
					if (locked.rows.length === 0)
						throw new KnowledgeError(404, "SOURCE_NOT_FOUND", "知识源不存在");
					await client.query(
						"UPDATE knowledge_sources SET title = $1, updated_at = $2 WHERE id = $3",
						[title, now, sourceId],
					);
					const next = await client.query(
						"SELECT COALESCE(MAX(version), 0) + 1 AS next FROM knowledge_versions WHERE source_id = $1",
						[sourceId],
					);
					nextVersion = Number(
						z.object({ next: z.coerce.number().int() }).parse(next.rows[0])
							.next,
					);
				}
				if (publish)
					await client.query(
						"UPDATE knowledge_versions SET status = 'superseded' WHERE source_id = $1 AND status = 'published' AND id <> $2",
						[sourceId, versionId],
					);
				await client.query(
					`INSERT INTO knowledge_versions(id, source_id, version, status, original_name, source_type, content_hash, stored_path, note, created_by, created_at, published_at)
					 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
					[
						versionId,
						sourceId,
						nextVersion,
						publish ? "published" : "draft",
						originalName,
						parsed.sourceType,
						contentHash,
						relativePath.split("\\").join("/"),
						note && note.length > 0 ? note : null,
						input.createdBy,
						now,
						publish ? now : null,
					],
				);
				for (const [index, entry] of parsed.entries.entries()) {
					const entryId = randomUUID();
					const vector = vectors?.[index];
					const searchText = [
						...knowledgeTokens(entry.code),
						...knowledgeTokens(entry.title),
						...knowledgeTokens(entry.content),
					].join(" ");
					await client.query(
						`INSERT INTO knowledge_entries(id, version_id, entry_key, title, kind, content, source_page, metadata, search_text, embedding, embedding_model)
						 VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10::vector, $11)`,
						[
							entryId,
							versionId,
							entry.code,
							entry.title,
							entry.kind,
							entry.content,
							entry.sourcePage ?? null,
							JSON.stringify(entry.metadata),
							searchText,
							vector ? vectorLiteral(vector) : null,
							vector && embeddingModel !== null ? embeddingModel : null,
						],
					);
				}
				await client.query("COMMIT");
			} catch (error) {
				await client.query("ROLLBACK").catch(() => undefined);
				await rm(absolutePath, { force: true });
				throw error;
			} finally {
				client.release();
			}
			const created = await detail(sourceId, versionId);
			if (created === undefined)
				throw new KnowledgeError(
					500,
					"IMPORT_FAILED",
					"知识文档导入后无法读取",
				);
			return created;
		},
		async publish(versionId) {
			const raw = await pool.query(
				"SELECT * FROM knowledge_versions WHERE id = $1",
				[versionId],
			);
			if (raw.rows.length === 0)
				throw new KnowledgeError(404, "VERSION_NOT_FOUND", "知识库版本不存在");
			const version = versionRowSchema.parse(raw.rows[0]);
			if (version.status === "published") {
				const current = await detail(version.source_id, versionId);
				if (current === undefined)
					throw new KnowledgeError(404, "SOURCE_NOT_FOUND", "知识源不存在");
				return current;
			}
			const now = Date.now();
			const client = await pool.connect();
			try {
				await client.query("BEGIN");
				const source = await client.query(
					"SELECT * FROM knowledge_sources WHERE id = $1 FOR UPDATE",
					[version.source_id],
				);
				if (source.rows.length === 0)
					throw new KnowledgeError(404, "SOURCE_NOT_FOUND", "知识源不存在");
				await client.query(
					"UPDATE knowledge_versions SET status = 'superseded' WHERE source_id = $1 AND status = 'published' AND id <> $2",
					[version.source_id, versionId],
				);
				await client.query(
					"UPDATE knowledge_versions SET status = 'published', published_at = $1 WHERE id = $2",
					[now, versionId],
				);
				await client.query(
					"UPDATE knowledge_sources SET updated_at = $1 WHERE id = $2",
					[now, version.source_id],
				);
				await client.query("COMMIT");
			} catch (error) {
				await client.query("ROLLBACK").catch(() => undefined);
				throw error;
			} finally {
				client.release();
			}
			const updated = await detail(version.source_id, versionId);
			if (updated === undefined)
				throw new KnowledgeError(404, "SOURCE_NOT_FOUND", "知识源不存在");
			return updated;
		},
		async search(input) {
			const query = input.query.trim();
			if (query.length < 1 || query.length > 500)
				throw new KnowledgeError(
					400,
					"INVALID_QUERY",
					"检索词需要 1–500 个字符",
				);
			const kind =
				input.kind === undefined
					? undefined
					: z.enum(KNOWLEDGE_KINDS).parse(input.kind);
			const limit = Math.min(10, Math.max(1, Math.floor(input.limit ?? 3)));
			const project =
				input.project === undefined || input.project === null
					? undefined
					: (normalizeProject(input.project) ?? undefined);
			const normalizedInput: KnowledgeSearchInput = {
				query,
				...(kind === undefined ? {} : { kind }),
				...(input.versionIds === undefined
					? {}
					: { versionIds: input.versionIds }),
				...(project === undefined ? {} : { project }),
			};
			if (
				normalizedInput.versionIds !== undefined &&
				normalizedInput.versionIds.length === 0
			)
				return { query, hits: [] };
			if (!embedder) {
				return { query, hits: await keywordSearch(normalizedInput, limit) };
			}
			let keywordHits: KnowledgeSearchHit[];
			let vectorHits: KnowledgeSearchHit[];
			try {
				[keywordHits, vectorHits] = await Promise.all([
					keywordSearch(normalizedInput, limit),
					vectorSearch(normalizedInput, limit),
				]);
			} catch (error) {
				if (error instanceof KnowledgeError) throw error;
				throw new KnowledgeError(
					502,
					"EMBEDDING_FAILED",
					`语义检索失败：${error instanceof Error ? error.message : String(error)}`,
					{ cause: error },
				);
			}
			return {
				query,
				hits: rrfMerge([keywordHits, vectorHits], (hit) => hit.entryId, limit),
			};
		},
		async snapshot(project) {
			const normalized = normalizeProject(project);
			if (normalized === null) return { createdAt: Date.now(), versionIds: [] };
			const result = await pool.query(
				`SELECT v.id FROM knowledge_versions v
				 JOIN knowledge_sources s ON s.id = v.source_id
				 WHERE v.status = 'published' AND (s.project IS NULL OR s.project = $1)
				 ORDER BY v.id`,
				[normalized],
			);
			return {
				createdAt: Date.now(),
				versionIds: z
					.object({ id: z.string() })
					.array()
					.parse(result.rows)
					.map((row) => row.id),
			};
		},
		query(snapshot, project) {
			return {
				search: (request) =>
					service.search({
						...request,
						project,
						versionIds: snapshot.versionIds,
					}),
			};
		},
		async close() {
			await pool.end();
		},
	};
	return service;
}
