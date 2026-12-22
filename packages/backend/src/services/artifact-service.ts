import { createHash } from "node:crypto";
import { lstat, readdir, readFile, realpath } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";
import { z } from "zod";
import type { RenderingConfig } from "../core/config/spec.ts";
import { withFeedbackBridge } from "../core/infra/preview-feedback.ts";
import {
	type ArtifactKind,
	assertArtifactName,
} from "../core/run/artifacts.ts";
import type { RunRecord, RunStore } from "../core/run/run-store.ts";
import { statePaths } from "../core/run/state-paths.ts";
import { isMissingPath } from "../utils/errors.ts";
import { mimeOf } from "../utils/mime.ts";

const snapshotSchema = z
	.object({
		version: z.literal(1),
		runId: z.string(),
		resourceRoot: z.enum(["", "app"]),
		previewEntry: z.string().optional(),
		files: z.array(
			z.object({
				name: z.string(),
				kind: z.enum(["html", "json", "markdown", "asset", "archive"]),
				bytes: z.number().int().nonnegative(),
				sha256: z.string().regex(/^[a-f0-9]{64}$/),
			}),
		),
	})
	.strict();
export type Snapshot = z.output<typeof snapshotSchema>;
export interface ArtifactInfo {
	name: string;
	kind: ArtifactKind;
	mime: string;
	bytes: number;
	mtime: number;
	runId?: string;
}
export interface ArtifactManifest {
	draft?: boolean;
	draftRevision?: string;
	/** The running static-HTML workspace is readable while the page is still being written. */
	live?: boolean;
	available: boolean;
	artifacts: ArtifactInfo[];
	previewEntry?: string;
	archive?: string;
	reason?: string;
	code?: string;
}
export class ArtifactAccessError extends Error {
	readonly status: number;
	readonly code: string;
	constructor(message: string, status: number, code: string) {
		super(message);
		this.status = status;
		this.code = code;
	}
}
export function projectPreviewKey(userId: string, project: string) {
	return createHash("sha256")
		.update(`${userId}\u0000${project}`)
		.digest("hex")
		.slice(0, 32);
}
/**
 * The entry document carries the feedback bridge, so a new server changes its bytes even though
 * the delivered file never changes. Only the resources it references may be cached forever.
 */
export function previewIsImmutable(name: string, immutable: boolean) {
	return name.endsWith(".html") ? false : immutable;
}
export function previewHeaders(
	name: string,
	origin: string,
	immutable: boolean,
	allowOrigin: string,
) {
	return {
		"content-type": mimeOf(name),
		"access-control-allow-origin": allowOrigin,
		vary: "Origin",
		"x-content-type-options": "nosniff",
		"cache-control": immutable
			? "private, max-age=31536000, immutable"
			: "no-store",
		"content-security-policy": `sandbox allow-scripts; default-src 'none'; style-src 'unsafe-inline' 'self' ${origin} https:; script-src 'unsafe-inline' 'self' ${origin} https:; img-src 'self' ${origin} data: https:; font-src 'self' ${origin} data: https:; connect-src 'self' ${origin} https:; media-src 'self' ${origin} data: https:; base-uri 'self'; object-src 'none'`,
	};
}
function missing(error: unknown) {
	return isMissingPath(error);
}
function safeName(name: string) {
	try {
		assertArtifactName(name);
	} catch {
		throw new ArtifactAccessError(
			"产物路径不合法",
			400,
			"INVALID_ARTIFACT_PATH",
		);
	}
}
function validId(id: string) {
	if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id))
		throw new ArtifactAccessError("运行标识不合法", 400, "INVALID_RUN_ID");
}
async function safeFile(root: string, name: string) {
	safeName(name);
	const path = join(root, name);
	try {
		const info = await lstat(path);
		if (!info.isFile() || info.isSymbolicLink())
			throw new ArtifactAccessError(
				"不能读取链接或非文件产物",
				403,
				"UNSAFE_ARTIFACT",
			);
		const [base, actual] = await Promise.all([realpath(root), realpath(path)]);
		const inside = relative(base, actual);
		if (inside.startsWith("..") || isAbsolute(inside))
			throw new ArtifactAccessError(
				"产物路径超出了交付目录",
				403,
				"UNSAFE_ARTIFACT",
			);
		return { path, info };
	} catch (error) {
		if (missing(error))
			throw new ArtifactAccessError(
				"交付文件不存在",
				404,
				"ARTIFACT_NOT_FOUND",
			);
		throw error;
	}
}
async function readSnapshot(runDir: string): Promise<Snapshot | undefined> {
	let raw: string;
	try {
		raw = await readFile(join(runDir, "delivery.json"), "utf8");
	} catch (error) {
		if (missing(error)) return undefined;
		throw error;
	}
	try {
		const metadata = snapshotSchema.parse(JSON.parse(raw));
		for (const file of metadata.files) safeName(file.name);
		if (metadata.previewEntry) safeName(metadata.previewEntry);
		return metadata;
	} catch (error) {
		if (error instanceof ArtifactAccessError) throw error;
		throw new ArtifactAccessError(
			"交付快照清单已损坏",
			500,
			"SNAPSHOT_CORRUPTED",
		);
	}
}
function snapshotEntry(metadata: Snapshot): string | undefined {
	const html = metadata.files.filter((file) => file.kind === "html");
	return metadata.previewEntry &&
		html.some((file) => file.name === metadata.previewEntry)
		? metadata.previewEntry
		: (html.find((file) => !file.name.includes("/"))?.name ?? html[0]?.name);
}
function presentation(
	artifacts: ArtifactInfo[],
	previewEntry?: string,
): Pick<ArtifactManifest, "previewEntry" | "archive"> {
	const html = artifacts
		.filter((file) => file.kind === "html")
		.map((file) => file.name);
	const entry =
		previewEntry && html.includes(previewEntry)
			? previewEntry
			: (html.find((name) => !name.includes("/")) ?? html[0]);
	return {
		...(entry ? { previewEntry: entry } : {}),
		...(artifacts.some(
			(file) => file.name === "project.zip" && file.kind === "archive",
		)
			? { archive: "project.zip" }
			: {}),
	};
}

export function createArtifactService(
	config: Pick<RenderingConfig, "rootDir" | "workspaceRoot">,
	store: RunStore,
) {
	const runsRoot = statePaths(config.rootDir).runs;
	const runDir = (id: string) => {
		validId(id);
		return join(runsRoot, id);
	};
	const conversationSchema = z
		.object({
			task: z.object({ target: z.string().optional() }).passthrough(),
		})
		.passthrough();
	async function runTarget(id: string): Promise<string | undefined> {
		let raw: string;
		try {
			raw = await readFile(statePaths(config.rootDir).conversation(id), "utf8");
		} catch (error) {
			if (missing(error)) return undefined;
			throw error;
		}
		try {
			return conversationSchema.parse(JSON.parse(raw)).task.target;
		} catch {
			return undefined;
		}
	}
	function runWorkspace(record: RunRecord) {
		return join(projectRoot(record.project, record.userId), ".runs", record.id);
	}
	const LIVE_DOCS = [
		"design/ux.md",
		"design/ui.md",
		"design/business.md",
		"design/brand.md",
	] as const;
	const isLiveDoc = (name: string) => LIVE_DOCS.some((doc) => doc === name);
	async function liveEntry(workspace: string) {
		for (const name of ["dist/index.html", "index.html"]) {
			try {
				const { info } = await safeFile(workspace, name);
				return { name, info };
			} catch (error) {
				if (error instanceof ArtifactAccessError) continue;
				throw error;
			}
		}
		return undefined;
	}
	async function liveDoc(
		workspace: string,
		name: string,
		runId: string,
	): Promise<ArtifactInfo | undefined> {
		try {
			const { info } = await safeFile(workspace, name);
			return {
				name,
				kind: "markdown",
				mime: mimeOf(name),
				bytes: info.size,
				mtime: info.mtimeMs,
				runId,
			};
		} catch (error) {
			if (error instanceof ArtifactAccessError) return undefined;
			throw error;
		}
	}
	async function liveManifest(
		record: RunRecord,
	): Promise<ArtifactManifest | undefined> {
		if (record.status !== "running" && record.status !== "queued")
			return undefined;
		if ((await runTarget(record.id)) !== "static-html") return undefined;
		const workspace = runWorkspace(record);
		const artifacts: ArtifactInfo[] = [];
		const entry = await liveEntry(workspace);
		if (entry)
			artifacts.push({
				name: "page.html",
				kind: "html",
				mime: mimeOf("page.html"),
				bytes: entry.info.size,
				mtime: entry.info.mtimeMs,
				runId: record.id,
			});
		for (const name of LIVE_DOCS) {
			const info = await liveDoc(workspace, name, record.id);
			if (info) artifacts.push(info);
		}
		if (artifacts.length === 0)
			return {
				available: false,
				live: true,
				artifacts: [],
				code: "GENERATING",
				reason: "页面仍在生成，文件写出后会实时更新。",
			};
		return {
			available: true,
			live: true,
			artifacts,
			...presentation(artifacts, entry ? "page.html" : undefined),
		};
	}
	async function readLiveArtifact(record: RunRecord, name: string) {
		const workspace = runWorkspace(record);
		if (name === "page.html") {
			const entry = await liveEntry(workspace);
			if (!entry)
				throw new ArtifactAccessError("页面尚未写出", 409, "GENERATING");
			return readFile(join(workspace, entry.name));
		}
		if (isLiveDoc(name)) {
			const { path } = await safeFile(workspace, name);
			return readFile(path);
		}
		throw new ArtifactAccessError("交付文件不存在", 404, "ARTIFACT_NOT_FOUND");
	}
	async function readLivePreview(record: RunRecord, name: string) {
		const workspace = runWorkspace(record);
		if (
			name === "page.html" ||
			name === "dist/index.html" ||
			name === "index.html"
		) {
			const entry = await liveEntry(workspace);
			if (!entry)
				throw new ArtifactAccessError("页面尚未写出", 409, "GENERATING");
			return {
				data: await readFile(join(workspace, entry.name)),
				name: entry.name,
			};
		}
		if (
			name.startsWith("design/") &&
			(name.endsWith(".md") || name.endsWith(".json"))
		) {
			const { path } = await safeFile(workspace, name);
			return { data: await readFile(path), name };
		}
		const candidates: { root: string; file: string }[] = [];
		if (name.startsWith("dist/"))
			candidates.push({ root: workspace, file: name });
		else {
			candidates.push({ root: join(workspace, "dist"), file: name });
			if (name.startsWith("assets/"))
				candidates.push({ root: workspace, file: name });
		}
		for (const candidate of candidates) {
			try {
				const { path } = await safeFile(candidate.root, candidate.file);
				return { data: await readFile(path), name: candidate.file };
			} catch (error) {
				if (error instanceof ArtifactAccessError && error.status === 404)
					continue;
				throw error;
			}
		}
		throw new ArtifactAccessError("预览文件不存在", 404, "ARTIFACT_NOT_FOUND");
	}
	async function runManifest(id: string): Promise<ArtifactManifest> {
		const record = store.get(id);
		if (!record)
			throw new ArtifactAccessError("任务不存在", 404, "RUN_NOT_FOUND");
		const live = await liveManifest(record);
		if (live !== undefined) return live;
		const delivery = await deliveryFor(id);
		if (delivery.kind === "unavailable") return delivery.manifest;
		const artifacts = await Promise.all(
			delivery.metadata.files.map(async (file): Promise<ArtifactInfo> => {
				const { info } = await safeFile(
					join(delivery.directory, "artifacts"),
					file.name,
				);
				return {
					name: file.name,
					kind: file.kind,
					mime: mimeOf(file.name),
					bytes: file.bytes,
					mtime: info.mtimeMs,
					runId: id,
				};
			}),
		);
		return {
			available: true,
			artifacts,
			...(delivery.draftRevision
				? { draft: true, draftRevision: delivery.draftRevision }
				: {}),
			...presentation(artifacts, snapshotEntry(delivery.metadata)),
		};
	}
	type ReadyDelivery = {
		readonly kind: "ready";
		readonly directory: string;
		readonly metadata: Snapshot;
		readonly draftRevision?: string;
	};
	type Delivery =
		| ReadyDelivery
		| { readonly kind: "unavailable"; readonly manifest: ArtifactManifest };

	async function deliveryFor(id: string): Promise<Delivery> {
		let directory = runDir(id);
		let draftRevision: string | undefined;
		const record = store.get(id);
		if (!record)
			throw new ArtifactAccessError("任务不存在", 404, "RUN_NOT_FOUND");
		if (record.status === "paused") {
			let preview: unknown;
			try {
				preview = JSON.parse(
					await readFile(join(directory, "preview.json"), "utf8"),
				);
			} catch (error) {
				if (!missing(error)) throw error;
			}
			if (preview !== undefined) {
				draftRevision = z
					.object({ revision: z.string().regex(/^[a-f0-9]{24}$/) })
					.parse(preview).revision;
				directory = join(directory, "previews", draftRevision);
			}
		}
		if (record.status !== "done" && draftRevision === undefined)
			return {
				kind: "unavailable",
				manifest: {
					available: false,
					artifacts: [],
					code:
						record.status === "running" || record.status === "queued"
							? "GENERATING"
							: "NOT_DELIVERED",
					reason:
						record.status === "running" || record.status === "queued"
							? "本次交付仍在生成。"
							: "这次任务没有完成交付，不会使用其他轮次的文件。",
				},
			};
		const metadata = await readSnapshot(directory);
		if (!metadata) {
			const modern = store
				.artifacts(id)
				.some((file) => file.path.startsWith(`${directory}/`));
			return {
				kind: "unavailable",
				manifest: {
					available: false,
					artifacts: [],
					code: modern ? "SNAPSHOT_MISSING" : "SNAPSHOT_UNAVAILABLE",
					reason: modern
						? "这次交付的快照文件已被移除。"
						: "这条旧历史没有独立的交付快照，可另行查看项目最新文件。",
				},
			};
		}
		if (metadata.runId !== id)
			throw new ArtifactAccessError(
				"交付快照归属不一致",
				500,
				"SNAPSHOT_CORRUPTED",
			);
		if (!draftRevision) {
			const records = new Map(
				store.artifacts(id).map((entry) => [entry.name, entry]),
			);
			const consistent = metadata.files.every((file) => {
				const record = records.get(file.name);
				return (
					record !== undefined &&
					record.bytes === file.bytes &&
					record.path === join(directory, "artifacts", file.name)
				);
			});
			if (records.size !== metadata.files.length || !consistent)
				throw new ArtifactAccessError(
					"交付清单与历史记录不一致",
					500,
					"SNAPSHOT_CORRUPTED",
				);
		}
		return {
			kind: "ready",
			directory,
			metadata,
			...(draftRevision === undefined ? {} : { draftRevision }),
		};
	}

	async function readRun(id: string, name: string) {
		const record = store.get(id);
		if (
			record &&
			(record.status === "running" || record.status === "queued") &&
			(await runTarget(id)) === "static-html"
		)
			return readLiveArtifact(record, name);
		const delivery = await deliveryFor(id);
		if (delivery.kind === "unavailable")
			throw new ArtifactAccessError(
				delivery.manifest.reason ?? "本次交付不可用",
				409,
				delivery.manifest.code ?? "NOT_DELIVERED",
			);
		return readArtifact(delivery, name);
	}

	async function readArtifact(
		delivery: ReadyDelivery,
		name: string,
	): Promise<Buffer> {
		safeName(name);
		const entry = delivery.metadata.files.find((file) => file.name === name);
		if (!entry)
			throw new ArtifactAccessError(
				"交付文件不存在",
				404,
				"ARTIFACT_NOT_FOUND",
			);
		const { path } = await safeFile(
			join(delivery.directory, "artifacts"),
			name,
		);
		const data = await readFile(path);
		if (createHash("sha256").update(data).digest("hex") !== entry.sha256)
			throw new ArtifactAccessError(
				"交付快照已被修改，无法作为原始结果读取",
				409,
				"SNAPSHOT_MODIFIED",
			);
		return data;
	}
	/** Each user owns a workspace subtree. */
	function projectRoot(project: string, userId = "default") {
		if (!/^[\p{Letter}\p{Number}_-]+$/u.test(project))
			throw new ArtifactAccessError("项目名称不合法", 400, "INVALID_PROJECT");
		if (!/^[a-zA-Z0-9_-]{1,64}$/.test(userId))
			throw new ArtifactAccessError("用户标识不合法", 400, "INVALID_USER");
		return join(config.workspaceRoot, "users", userId, project);
	}
	async function projectMetadata(project: string, userId = "default") {
		return readSnapshot(projectRoot(project, userId));
	}
	async function projectManifest(
		project: string,
		userId = "default",
	): Promise<ArtifactManifest> {
		const root = join(projectRoot(project, userId), "artifacts");
		const key = projectPreviewKey(userId, project);
		// The preview host carries only the key, so remember who it belongs to before handing it out.
		store.rememberPreview(key, userId, project);
		const metadata = await projectMetadata(project, userId);
		if (metadata) return runManifest(metadata.runId);
		const artifacts: ArtifactInfo[] = [];
		async function visit(directory: string, prefix: string) {
			let entries: string[];
			try {
				entries = await readdir(directory);
			} catch (error) {
				if (missing(error) && !prefix) return;
				throw error;
			}
			for (const entry of entries.sort()) {
				const name = prefix ? `${prefix}/${entry}` : entry;
				const path = join(directory, entry);
				const info = await lstat(path);
				if (info.isSymbolicLink())
					throw new ArtifactAccessError(
						"项目产物不能包含符号链接",
						403,
						"UNSAFE_ARTIFACT",
					);
				if (info.isDirectory()) await visit(path, name);
				else if (info.isFile()) {
					const kind = name.includes("/")
						? "asset"
						: name.endsWith(".html")
							? "html"
							: name.endsWith(".json")
								? "json"
								: name.endsWith(".md")
									? "markdown"
									: "asset";
					artifacts.push({
						name,
						kind,
						mime: mimeOf(name),
						bytes: info.size,
						mtime: info.mtimeMs,
						...(metadata ? { runId: metadata.runId } : {}),
					});
				}
			}
		}
		await visit(root, "");
		return {
			available: true,
			artifacts,
			...presentation(artifacts),
		};
	}
	async function readProject(
		project: string,
		name: string,
		userId = "default",
	) {
		const metadata = await projectMetadata(project, userId);
		if (metadata) return readRun(metadata.runId, name);
		const { path } = await safeFile(
			join(projectRoot(project, userId), "artifacts"),
			name,
		);
		return readFile(path);
	}
	async function projectForKey(key: string) {
		if (!/^[a-f0-9]{32}$/.test(key))
			throw new ArtifactAccessError("预览标识不合法", 400, "INVALID_PREVIEW");
		const owner = store.previewOwner(key);
		if (owner) return { project: owner.project, userId: owner.userId };
		throw new ArtifactAccessError("项目预览不存在", 404, "PROJECT_NOT_FOUND");
	}
	async function previewResource(host: string, file: string) {
		const preview = (data: Buffer, name: string, immutable: boolean) => ({
			data: name.endsWith(".html")
				? Buffer.from(withFeedbackBridge(data.toString("utf8")))
				: data,
			name,
			immutable: previewIsImmutable(name, immutable),
		});
		if (host.startsWith("project-")) {
			const { project, userId } = await projectForKey(host.slice(8));
			const metadata = await projectMetadata(project, userId);
			const entry = metadata ? snapshotEntry(metadata) : undefined;
			const name =
				file === entry || !metadata?.resourceRoot
					? file
					: `${metadata.resourceRoot}/${file}`;
			return preview(await readProject(project, name, userId), name, false);
		}
		const record = store.get(host);
		if (
			record &&
			(record.status === "running" || record.status === "queued") &&
			(await runTarget(host)) === "static-html"
		) {
			const live = await readLivePreview(record, file);
			return preview(live.data, live.name, false);
		}
		const delivery = await deliveryFor(host);
		if (delivery.kind === "unavailable")
			throw new ArtifactAccessError(
				delivery.manifest.reason ?? "本次交付不可用",
				409,
				delivery.manifest.code ?? "NOT_DELIVERED",
			);
		const entry = snapshotEntry(delivery.metadata);
		const name =
			file === entry || delivery.metadata.resourceRoot === undefined
				? file
				: `${delivery.metadata.resourceRoot}/${file}`;
		return preview(
			await readArtifact(delivery, name),
			name,
			delivery.draftRevision === undefined,
		);
	}
	return {
		runManifest,
		readRun,
		projectManifest,
		readProject,
		previewResource,
	};
}
