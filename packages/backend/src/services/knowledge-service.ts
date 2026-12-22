import { createHash, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { KnowledgeSnapshotRecord } from "../core/agents/agent-runtime.ts";
import {
	KnowledgeParseError,
	parseKnowledgeDocument,
} from "../core/knowledge/parse.ts";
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

	constructor(status: number, code: string, message: string) {
		super(message);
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
	readonly dbPath: string;
	list(): readonly KnowledgeSourceSummary[];
	source(id: string, versionId?: string): KnowledgeSourceDetail | undefined;
	importDocument(input: ImportKnowledgeInput): Promise<KnowledgeSourceDetail>;
	publish(versionId: string): KnowledgeSourceDetail;
	search(input: KnowledgeSearchInput): Promise<KnowledgeSearchResult>;
	snapshot(project: string | null): KnowledgeSnapshotRecord;
	query(
		snapshot: KnowledgeSnapshotRecord,
		project: string | null,
	): KnowledgeQuery;
	close(): void;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS knowledge_sources (
  id         TEXT PRIMARY KEY,
  title      TEXT NOT NULL,
  project    TEXT,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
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
  created_at    INTEGER NOT NULL,
  published_at  INTEGER,
  UNIQUE (source_id, version)
);

CREATE TABLE IF NOT EXISTS knowledge_entries (
  id          TEXT PRIMARY KEY,
  version_id  TEXT NOT NULL REFERENCES knowledge_versions(id) ON DELETE CASCADE,
  entry_key   TEXT NOT NULL,
  title       TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('clause', 'component', 'example', 'general')),
  content     TEXT NOT NULL,
  source_page INTEGER,
  metadata    TEXT NOT NULL DEFAULT '{}',
  UNIQUE (version_id, entry_key)
);

CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_fts USING fts5(
  entry_id UNINDEXED,
  code,
  title,
  content,
  tokenize = 'unicode61'
);

CREATE INDEX IF NOT EXISTS knowledge_versions_source_idx ON knowledge_versions(source_id, version DESC);
CREATE INDEX IF NOT EXISTS knowledge_entries_version_idx ON knowledge_entries(version_id);
CREATE INDEX IF NOT EXISTS knowledge_entries_key_idx ON knowledge_entries(entry_key);
`;

const sourceRowSchema = z.object({
	id: z.string(),
	title: z.string(),
	project: z.string().nullable(),
	created_by: z.string(),
	created_at: z.number(),
	updated_at: z.number(),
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
	created_at: z.number(),
	published_at: z.number().nullable(),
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
	metadata: z.string(),
});
type EntryRow = z.infer<typeof entryRowSchema>;

const hitRowSchema = z.object({
	id: z.string(),
	entry_key: z.string(),
	title: z.string(),
	kind: z.enum(["clause", "component", "example", "general"]),
	content: z.string(),
	source_page: z.number().nullable(),
	metadata: z.string(),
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
	const metadata = z
		.record(z.string(), z.unknown())
		.parse(JSON.parse(row.metadata));
	return {
		id: row.id,
		code: row.entry_key,
		title: row.title,
		kind: row.kind as KnowledgeKind,
		content: row.content,
		...(row.source_page === null ? {} : { sourcePage: row.source_page }),
		metadata,
	};
}

function hitFromRow(row: z.infer<typeof hitRowSchema>): KnowledgeSearchHit {
	const metadata = z
		.record(z.string(), z.unknown())
		.parse(JSON.parse(row.metadata));
	return {
		entryId: row.id,
		sourceId: row.source_id,
		versionId: row.version_id,
		code: row.entry_key,
		title: row.title,
		kind: row.kind as KnowledgeKind,
		content: row.content,
		...(row.source_page === null ? {} : { sourcePage: row.source_page }),
		metadata,
		sourceTitle: row.source_title,
		version: row.version,
		project: row.project,
	};
}

function escapeLike(value: string): string {
	return value.replace(/[\\%_]/gu, (char) => `\\${char}`);
}

/**
 * Workspace knowledge base: versioned, citable design clauses/components/examples on SQLite
 * (FTS5 keyword index) with per-project visibility and run-level version snapshots.
 */
export function createKnowledgeService(options: {
	readonly rootDir: string;
	/** Test override; defaults to `.rendering/knowledge.db` under the workspace. */
	readonly databasePath?: string;
}): KnowledgeService {
	const paths = statePaths(options.rootDir);
	const dbPath = options.databasePath ?? paths.knowledgeDb;
	if (dbPath !== ":memory:")
		mkdirSync(join(paths.knowledge), { recursive: true });
	const db = new DatabaseSync(dbPath);
	db.exec("PRAGMA busy_timeout = 5000");
	db.exec("PRAGMA journal_mode = WAL");
	db.exec("PRAGMA foreign_keys = ON");
	db.exec(SCHEMA);

	const sourceById = db.prepare("SELECT * FROM knowledge_sources WHERE id = ?");
	const versionsBySource = db.prepare(
		`SELECT v.*, (SELECT COUNT(*) FROM knowledge_entries e WHERE e.version_id = v.id) AS entries
		 FROM knowledge_versions v WHERE v.source_id = ? ORDER BY v.version DESC`,
	);
	const sourcesAll = db.prepare(
		"SELECT * FROM knowledge_sources ORDER BY updated_at DESC, created_at DESC",
	);
	const versionById = db.prepare(
		`SELECT v.*, (SELECT COUNT(*) FROM knowledge_entries e WHERE e.version_id = v.id) AS entries
		 FROM knowledge_versions v WHERE v.id = ?`,
	);
	const entriesByVersion = db.prepare(
		"SELECT * FROM knowledge_entries WHERE version_id = ? ORDER BY entry_key",
	);
	const nextVersionNumber = db.prepare(
		"SELECT COALESCE(MAX(version), 0) + 1 AS next FROM knowledge_versions WHERE source_id = ?",
	);
	const insertSource = db.prepare(
		"INSERT INTO knowledge_sources(id, title, project, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
	);
	const updateSource = db.prepare(
		"UPDATE knowledge_sources SET title = ?, updated_at = ? WHERE id = ?",
	);
	const insertVersion = db.prepare(
		`INSERT INTO knowledge_versions(id, source_id, version, status, original_name, source_type, content_hash, stored_path, note, created_by, created_at, published_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
	);
	const supersedePublished = db.prepare(
		"UPDATE knowledge_versions SET status = 'superseded' WHERE source_id = ? AND status = 'published' AND id <> ?",
	);
	const publishVersion = db.prepare(
		"UPDATE knowledge_versions SET status = 'published', published_at = ? WHERE id = ?",
	);
	const insertEntry = db.prepare(
		"INSERT INTO knowledge_entries(id, version_id, entry_key, title, kind, content, source_page, metadata) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
	);
	const insertFts = db.prepare(
		"INSERT INTO knowledge_fts(entry_id, code, title, content) VALUES (?, ?, ?, ?)",
	);
	const publishedVersionIds = db.prepare(
		`SELECT v.id FROM knowledge_versions v
		 JOIN knowledge_sources s ON s.id = v.source_id
		 WHERE v.status = 'published' AND (s.project IS NULL OR s.project = ?)
		 ORDER BY v.id`,
	);

	function versionsFor(sourceId: string): readonly KnowledgeVersionSummary[] {
		return versionRowSchema
			.array()
			.parse(versionsBySource.all(sourceId))
			.map(versionSummary);
	}

	function summarize(row: SourceRow): KnowledgeSourceSummary {
		const versions = versionsFor(row.id);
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

	function detail(
		sourceId: string,
		versionId?: string,
	): KnowledgeSourceDetail | undefined {
		const rawSource = sourceById.get(sourceId);
		if (rawSource === undefined) return undefined;
		const row = sourceRowSchema.parse(rawSource);
		const summary = summarize(row);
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
						.parse(entriesByVersion.all(selected.id))
						.map(entryFromRow);
		return {
			...summary,
			...(selected === undefined ? {} : { selectedVersionId: selected.id }),
			entries,
		};
	}

	function whereFilters(input: {
		readonly versionIds?: readonly string[];
		readonly project?: string | null;
		readonly kind?: KnowledgeKind;
	}): { sql: string; params: (string | number)[] } {
		const clauses: string[] = [];
		const params: (string | number)[] = [];
		if (input.versionIds !== undefined) {
			if (input.versionIds.length === 0) return { sql: " AND 0", params: [] };
			clauses.push(`v.id IN (${input.versionIds.map(() => "?").join(", ")})`);
			params.push(...input.versionIds);
		} else {
			clauses.push("v.status = 'published'");
			if (input.project !== undefined && input.project !== null) {
				clauses.push("(s.project IS NULL OR s.project = ?)");
				params.push(input.project);
			}
		}
		if (input.kind !== undefined) {
			clauses.push("e.kind = ?");
			params.push(input.kind);
		}
		return { sql: ` AND ${clauses.join(" AND ")}`, params };
	}

	function searchRows(
		input: KnowledgeSearchInput,
		limit: number,
	): KnowledgeSearchHit[] {
		const filters = whereFilters(input);
		const tokens = knowledgeQueryTokens(input.query);
		const needsSubstring =
			tokens.length === 0 ||
			tokens.some(
				(token) => [...token].length === 1 && /\p{Script=Han}/u.test(token),
			);
		if (!needsSubstring) {
			const match = tokens
				.map((token) => `"${token.replaceAll('"', '""')}"`)
				.join(" OR ");
			const rows = db
				.prepare(
					`SELECT e.id, e.entry_key, e.title, e.kind, e.content, e.source_page, e.metadata,
					        v.id AS version_id, v.version, v.source_id, s.title AS source_title, s.project
					 FROM knowledge_fts
					 JOIN knowledge_entries e ON e.id = knowledge_fts.entry_id
					 JOIN knowledge_versions v ON v.id = e.version_id
					 JOIN knowledge_sources s ON s.id = v.source_id
					 WHERE knowledge_fts MATCH ?${filters.sql}
					 ORDER BY bm25(knowledge_fts, 0.0, 8.0, 5.0, 1.0), v.version DESC
					 LIMIT ?`,
				)
				.all(match, ...filters.params, limit);
			if (rows.length > 0)
				return hitRowSchema.array().parse(rows).map(hitFromRow);
		}
		const like = `%${escapeLike(input.query.trim())}%`;
		const rows = db
			.prepare(
				`SELECT e.id, e.entry_key, e.title, e.kind, e.content, e.source_page, e.metadata,
				        v.id AS version_id, v.version, v.source_id, s.title AS source_title, s.project
				 FROM knowledge_entries e
				 JOIN knowledge_versions v ON v.id = e.version_id
				 JOIN knowledge_sources s ON s.id = v.source_id
				 WHERE (e.entry_key LIKE ? ESCAPE '\\' OR e.title LIKE ? ESCAPE '\\' OR e.content LIKE ? ESCAPE '\\')${filters.sql}
				 ORDER BY CASE
				   WHEN lower(e.entry_key) = lower(?) THEN 0
				   WHEN e.title LIKE ? ESCAPE '\\' THEN 1
				   ELSE 2
				 END, v.version DESC
				 LIMIT ?`,
			)
			.all(
				like,
				like,
				like,
				...filters.params,
				input.query.trim(),
				like,
				limit,
			);
		return hitRowSchema.array().parse(rows).map(hitFromRow);
	}

	const service: KnowledgeService = {
		dbPath,
		list() {
			return sourceRowSchema.array().parse(sourcesAll.all()).map(summarize);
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
			const existingRow =
				input.sourceId === undefined
					? undefined
					: sourceById.get(input.sourceId);
			if (input.sourceId !== undefined && existingRow === undefined)
				throw new KnowledgeError(404, "SOURCE_NOT_FOUND", "知识源不存在");
			const existing =
				existingRow === undefined
					? undefined
					: sourceRowSchema.parse(existingRow);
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
			const publish = input.publish === true;
			db.exec("BEGIN IMMEDIATE");
			try {
				if (existing === undefined) {
					insertSource.run(sourceId, title, project, input.createdBy, now, now);
				} else {
					updateSource.run(title, now, sourceId);
				}
				if (publish) supersedePublished.run(sourceId, versionId);
				const next = z
					.object({ next: z.number() })
					.parse(nextVersionNumber.get(sourceId));
				insertVersion.run(
					versionId,
					sourceId,
					next.next,
					publish ? "published" : "draft",
					originalName,
					parsed.sourceType,
					contentHash,
					relativePath.split("\\").join("/"),
					note && note.length > 0 ? note : null,
					input.createdBy,
					now,
					publish ? now : null,
				);
				for (const entry of parsed.entries) {
					const entryId = randomUUID();
					insertEntry.run(
						entryId,
						versionId,
						entry.code,
						entry.title,
						entry.kind,
						entry.content,
						entry.sourcePage ?? null,
						JSON.stringify(entry.metadata),
					);
					insertFts.run(
						entryId,
						knowledgeTokens(entry.code).join(" "),
						knowledgeTokens(entry.title).join(" "),
						knowledgeTokens(entry.content).join(" "),
					);
				}
				db.exec("COMMIT");
			} catch (error) {
				db.exec("ROLLBACK");
				await rm(absolutePath, { force: true });
				throw error;
			}
			const created = detail(sourceId, versionId);
			if (created === undefined)
				throw new KnowledgeError(
					500,
					"IMPORT_FAILED",
					"知识文档导入后无法读取",
				);
			return created;
		},
		publish(versionId) {
			const raw = versionById.get(versionId);
			if (raw === undefined)
				throw new KnowledgeError(404, "VERSION_NOT_FOUND", "知识库版本不存在");
			const version = versionRowSchema.parse(raw);
			if (version.status === "published") {
				const current = detail(version.source_id, versionId);
				if (current === undefined)
					throw new KnowledgeError(404, "SOURCE_NOT_FOUND", "知识源不存在");
				return current;
			}
			const now = Date.now();
			db.exec("BEGIN IMMEDIATE");
			try {
				supersedePublished.run(version.source_id, versionId);
				publishVersion.run(now, versionId);
				const source = sourceRowSchema.parse(sourceById.get(version.source_id));
				updateSource.run(source.title, now, version.source_id);
				db.exec("COMMIT");
			} catch (error) {
				db.exec("ROLLBACK");
				throw error;
			}
			const updated = detail(version.source_id, versionId);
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
			const hits = searchRows(
				{
					query,
					...(kind === undefined ? {} : { kind }),
					...(input.versionIds === undefined
						? {}
						: { versionIds: input.versionIds }),
					...(project === undefined ? {} : { project }),
				},
				limit,
			);
			return { query, hits };
		},
		snapshot(project) {
			const normalized = normalizeProject(project);
			if (normalized === null) return { createdAt: Date.now(), versionIds: [] };
			const rows = z
				.object({ id: z.string() })
				.array()
				.parse(publishedVersionIds.all(normalized));
			return {
				createdAt: Date.now(),
				versionIds: rows.map((row) => row.id),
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
		close() {
			db.close();
		},
	};

	return service;
}
