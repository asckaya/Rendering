/**
 * Build structured knowledge bundles from the repository's verified design-system files
 * and import them into the PostgreSQL + pgvector knowledge base.
 *
 *   bun scripts/import-design-knowledge.ts --dry-run
 *   bun scripts/import-design-knowledge.ts --publish
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  embeddingFromEnv,
  type KnowledgeEmbedder,
} from '../packages/backend/src/core/knowledge/embedding.ts';
import type { KnowledgeKind } from '../packages/backend/src/core/knowledge/types.ts';
import { createKnowledgeService } from '../packages/backend/src/services/knowledge-service.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const designRoot = join(root, 'config/design-systems/eastern');
const componentsRoot = join(designRoot, 'components');
const outDir = join(root, '.rendering/knowledge-import');

interface BundleEntry {
  readonly code: string;
  readonly title: string;
  readonly kind: KnowledgeKind;
  readonly content: string;
  readonly sourcePage?: number;
  readonly metadata: Readonly<Record<string, unknown>>;
}

interface KnowledgeBundle {
  readonly key: string;
  readonly title: string;
  readonly note: string;
  readonly entries: readonly BundleEntry[];
}

function sourcePath(path: string): string {
  return relative(root, path).split('\\').join('/');
}

function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

async function json<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, 'utf8')) as T;
}

async function text(path: string): Promise<string> {
  return readFile(path, 'utf8');
}

function markdownSections(markdown: string): { heading: string; body: string }[] {
  const sections: { heading: string; lines: string[] }[] = [];
  let current: { heading: string; lines: string[] } | undefined;
  let inFence = false;
  let fence = '';
  for (const line of markdown.replace(/\r\n?/g, '\n').split('\n')) {
    const marker = /^\s*(```+|~~~+)/u.exec(line)?.[1]?.[0];
    if (marker !== undefined) {
      if (!inFence) {
        inFence = true;
        fence = marker;
      } else if (fence === marker) inFence = false;
    }
    const heading = !inFence ? /^##\s+(.+?)\s*#*\s*$/u.exec(line) : null;
    if (heading?.[1] !== undefined) {
      if (current)
        sections.push({
          heading: current.heading,
          lines: current.lines,
        });
      current = { heading: heading[1].trim(), lines: [] };
    } else if (current) current.lines.push(line);
  }
  if (current) sections.push({ heading: current.heading, lines: current.lines });
  return sections.map(({ heading, lines }) => ({
    heading,
    body: lines.join('\n').trim(),
  }));
}

function sha256(bytes: string | Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

async function buildBrandBundle(): Promise<KnowledgeBundle> {
  const sourceFile = join(designRoot, 'source/brand-basics.pdf');
  const rulesPath = join(designRoot, 'knowledge/rules.json');
  const pageIndexPath = join(designRoot, 'knowledge/page-index.json');
  const tokenPath = join(designRoot, 'knowledge/token-provenance.json');
  const assetsPath = join(designRoot, 'assets/manifest.json');
  const logoUsagePath = join(designRoot, 'knowledge/logo-usage.md');
  const designDocPath = join(designRoot, 'DESIGN.md');
  const extractedTextPath = join(designRoot, 'source/extracted-text.txt');
  const [
    sourceHash,
    rulesFile,
    pageFile,
    tokenFile,
    assetsFile,
    logoUsage,
    designDoc,
    extractedText,
  ] = await Promise.all([
    readFile(sourceFile).then((bytes) => sha256(bytes)),
    json<{
      version: number;
      source: string;
      pageNumbering: string;
      rules: {
        id: string;
        status: string;
        sourcePages: number[];
        sourceSections: string[];
        statement: string;
        evidence: string[];
      }[];
    }>(rulesPath),
    json<{
      pages: {
        pdfPage: number;
        title: string;
        evidence: string;
        textLayer: boolean;
        review: string;
        coverageNote: string;
      }[];
    }>(pageIndexPath),
    json<{
      groups: Record<
        string,
        Record<
          string,
          {
            value: string;
            status: string;
            basis: string;
          }
        >
      >;
    }>(tokenPath),
    json<{
      assets: {
        id: string;
        title: string;
        path: string;
        status: string;
        sourcePage: number;
        sourceSection: string;
        width: number;
        height: number;
        artworkSizePx: number[] | null;
        background: string;
        usage: string;
        sha256: string;
      }[];
    }>(assetsPath),
    text(logoUsagePath),
    text(designDocPath),
    text(extractedTextPath),
  ]);
  const entries: BundleEntry[] = [];
  for (const rule of rulesFile.rules) {
    const sections = rule.sourceSections.join(' / ');
    const pages = rule.sourcePages.join('、');
    const titleBase = rule.statement.split(/[。；]/u)[0] ?? rule.id;
    const pageTitles = pageFile.pages
      .filter((page) => rule.sourcePages.includes(page.pdfPage))
      .map((page) => `第 ${page.pdfPage} 页 ${page.title}`);
    entries.push({
      code: rule.id,
      title: `${sections} · ${titleBase}`.slice(0, 120),
      kind: 'clause',
      content: [
        rule.statement,
        `来源：PDF 第 ${pages} 页，${sections}，状态：${rule.status}`,
        ...(pageTitles.length ? [`页面：${pageTitles.join('；')}`] : []),
        `证据：${rule.evidence.join('；')}`,
      ].join('\n'),
      sourcePage: rule.sourcePages[0] ?? 1,
      metadata: {
        ruleId: rule.id,
        sourcePages: rule.sourcePages,
        sourceSections: rule.sourceSections,
        status: rule.status,
        evidence: rule.evidence,
        sourcePath: sourcePath(rulesPath),
        pdfPath: sourcePath(sourceFile),
        pdfSha256: sourceHash,
      },
    });
  }
  for (const page of pageFile.pages) {
    entries.push({
      code: `PAGE-${String(page.pdfPage).padStart(2, '0')}`,
      title: `第 ${page.pdfPage} 页 · ${page.title}`,
      kind: 'general',
      content: [
        `PDF 第 ${page.pdfPage} 页：${page.title}`,
        `文字层：${page.textLayer ? '有' : '无（需按页面图像核对）'}`,
        `审核状态：${page.review}`,
        page.coverageNote,
        `页面图像：${page.evidence}`,
      ].join('\n'),
      sourcePage: page.pdfPage,
      metadata: {
        pdfPage: page.pdfPage,
        title: page.title,
        evidence: page.evidence,
        textLayer: page.textLayer,
        review: page.review,
        coverageNote: page.coverageNote,
        sourcePath: sourcePath(pageIndexPath),
        pdfPath: sourcePath(sourceFile),
      },
    });
  }
  for (const [index, part] of extractedText.split('\f').entries()) {
    const pdfPage = index + 1;
    if (pdfPage > 13) break;
    const cleaned = part
      .split(/\r?\n/u)
      .map((line) => line.replace(/[ \t]+/gu, ' ').trim())
      .filter((line) => line.length > 0)
      .join('\n');
    if (!cleaned) continue;
    const pageTitle =
      pageFile.pages.find((page) => page.pdfPage === pdfPage)?.title ?? `第 ${pdfPage} 页`;
    entries.push({
      code: `PAGE-TEXT-${String(pdfPage).padStart(2, '0')}`,
      title: `第 ${pdfPage} 页文字 · ${pageTitle}`,
      kind: 'general',
      content: `PDF 第 ${pdfPage} 页文字层：\n${cleaned}`,
      sourcePage: pdfPage,
      metadata: {
        pdfPage,
        textLayer: true,
        title: pageTitle,
        sourcePath: sourcePath(extractedTextPath),
        pdfPath: sourcePath(sourceFile),
      },
    });
  }
  const tokenLabels: Record<string, string> = {
    color: '亮色',
    colorDark: '深色',
    font: '字体',
    radius: '圆角',
    space: '间距',
  };
  for (const [group, items] of Object.entries(tokenFile.groups)) {
    entries.push({
      code: `TOKEN-${group.replace(/[A-Z]/gu, (char) => `-${char}`).toUpperCase()}`,
      title: `设计令牌来源 · ${tokenLabels[group] ?? group}`,
      kind: 'clause',
      content: [
        `令牌组：${tokenLabels[group] ?? group}`,
        ...Object.entries(items).map(
          ([name, item]) => `- ${name} = ${item.value}（${item.status}；${item.basis}）`,
        ),
      ].join('\n'),
      metadata: {
        group,
        items: plain(items),
        sourcePath: sourcePath(tokenPath),
        note: 'confirmed 仅表示有 PDF 原文依据；product-default 为产品默认值，不是官方 VIS 数值。',
      },
    });
  }
  for (const [index, section] of markdownSections(logoUsage).entries()) {
    entries.push({
      code: `LOGO-USAGE-${index + 1}`,
      title: `Logo 选用与交付 · ${section.heading}`,
      kind: 'clause',
      content: section.body,
      metadata: {
        section: section.heading,
        sourcePath: sourcePath(logoUsagePath),
      },
    });
  }
  for (const asset of assetsFile.assets) {
    const visible = asset.artworkSizePx
      ? `可见图形 ${asset.artworkSizePx[0]}×${asset.artworkSizePx[1]} px`
      : '可见图形尺寸见原稿';
    entries.push({
      code: `ASSET-${asset.id}`,
      title: `${asset.title}（${asset.path}）`,
      kind: 'general',
      content: [
        `素材：${asset.title}`,
        `文件：${asset.path}；状态：${asset.status}；背景：${asset.background}`,
        `图片尺寸：${asset.width}×${asset.height} px；${visible}`,
        `用途：${asset.usage}`,
        `来源：PDF 第 ${asset.sourcePage} 页 ${asset.sourceSection}`,
        `SHA-256：${asset.sha256}`,
      ].join('\n'),
      sourcePage: asset.sourcePage,
      metadata: {
        ...plain(asset),
        sourcePath: sourcePath(assetsPath),
        pdfPath: sourcePath(sourceFile),
      },
    });
  }
  entries.push({
    code: 'GUIDE-DESIGN-SYSTEM',
    title: '东航品牌知识与素材入口',
    kind: 'general',
    content: designDoc.trim().slice(0, 1800),
    metadata: {
      sourcePath: sourcePath(designDocPath),
      pdfPath: sourcePath(sourceFile),
      sourceCoverage: 'A1、A2、A3、A4 至 A4.08；A5/A6/A7 详细章节未提供',
    },
  });
  return {
    key: 'brand',
    title: '东航品牌视觉识别系统',
    note: '从 brand-basics.pdf 及已核对的结构化资料导入；保留页码、章节、状态和证据路径',
    entries,
  };
}

async function buildComponentsBundle(): Promise<KnowledgeBundle> {
  const index = await json<{
    name: string;
    scope: string;
    runtime: Record<string, unknown>;
    usage: Record<string, string>;
    components: ComponentEntry[];
    compositions: ComponentEntry[];
  }>(join(componentsRoot, 'index.json'));
  const visualPath = join(componentsRoot, 'VISUAL.md');
  const readmePath = join(componentsRoot, 'README.md');
  const tokensPath = join(componentsRoot, 'tokens.json');
  const catalogPath = join(componentsRoot, 'catalog.json');
  const [visual, readme, tokensFile, catalog] = await Promise.all([
    text(visualPath),
    text(readmePath),
    json<Record<string, unknown>>(tokensPath),
    json<{
      source: string;
      format: string;
      components: {
        id: string;
        category: string;
        name: string;
        serves: string;
        sourceArchive?: string;
        sourceEntry: string;
        html: string;
        preview: string;
        svgCount: number;
        sharedStyle?: string;
      }[];
    }>(catalogPath),
  ]);
  const entries: BundleEntry[] = [];
  for (const { component, composition } of [
    ...index.components.map((component) => ({ component, composition: false })),
    ...index.compositions.map((component) => ({
      component,
      composition: true,
    })),
  ]) {
    entries.push({
      code: `COMP-${component.id}`,
      title: `${component.name}（${component.id}）${composition ? ' · 组合示例' : ''}`,
      kind: 'component',
      content: [
        `组件：${component.name}（${component.id}）${composition ? '，组合示例' : ''}`,
        `用途：${component.role}`,
        `结构：${component.anatomy.join('、')}`,
        `状态：${component.states.join('、')}`,
        `键盘：${component.keyboard}`,
        `规则：${component.rules.join(' ')}`,
        `Demo：${component.demo}；复用说明：${index.usage.reuse ?? ''}`,
        `检查标记：样式 ${component.check.style}${component.check.script ? `；脚本 ${component.check.script}` : ''}`,
      ].join('\n'),
      metadata: {
        ...plain(component),
        composition,
        sourcePath: sourcePath(join(componentsRoot, 'index.json')),
        demoPath: `config/design-systems/eastern/components/${component.demo}`,
        usage: plain(index.usage),
      },
    });
    entries.push({
      code: `DEMO-${component.id}`,
      title: `${component.name} demo · ${component.demo}`,
      kind: 'example',
      content: [
        `示例文件：${component.demo}`,
        `组件：${component.name}（${component.id}）`,
        `说明：${component.role}`,
        `结构：${component.anatomy.join('、')}；状态：${component.states.join('、')}`,
        `使用方式：${index.usage.markup}`,
      ].join('\n'),
      metadata: {
        componentId: component.id,
        demo: component.demo,
        check: plain(component.check),
        files: plain(component.files),
        sourcePath: sourcePath(join(componentsRoot, component.demo)),
      },
    });
  }
  for (const [indexNumber, section] of markdownSections(visual).entries()) {
    entries.push({
      code: `VISUAL-${indexNumber + 1}`,
      title: `视觉完成度 · ${section.heading}`,
      kind: 'clause',
      content: section.body,
      metadata: {
        section: section.heading,
        sourcePath: sourcePath(visualPath),
      },
    });
  }
  for (const [indexNumber, section] of markdownSections(readme).entries()) {
    entries.push({
      code: `COMP-README-${indexNumber + 1}`,
      title: `组件库说明 · ${section.heading}`,
      kind: 'general',
      content: section.body,
      metadata: {
        section: section.heading,
        sourcePath: sourcePath(readmePath),
      },
    });
  }
  const metadata = plain(tokensFile);
  for (const group of ['color', 'font', 'space', 'radius', 'shadow', 'layout', 'component']) {
    if (!(group in tokensFile)) continue;
    entries.push({
      code: `COMP-TOKEN-${group.toUpperCase()}`,
      title: `组件令牌 · ${group}`,
      kind: 'general',
      content: JSON.stringify(tokensFile[group], null, 2),
      metadata: {
        group,
        name: tokensFile.name,
        version: tokensFile.version,
        status: tokensFile.status,
        sourcePath: sourcePath(tokensPath),
        source: metadata.source,
      },
    });
  }
  for (const component of catalog.components) {
    entries.push({
      code: `CATALOG-${component.id.replace(/^ceair\./u, '').replace(/[^a-zA-Z0-9-]+/gu, '-')}`,
      title: `企业原始组件 · ${component.name}（${component.id}）`,
      kind: 'component',
      content: [
        `组件：${component.name}（${component.id}）`,
        `用途：${component.serves}`,
        `原始压缩包：${component.sourceArchive ?? '未注明'}；原始入口：${component.sourceEntry}`,
        `HTML：${component.html}；预览：${component.preview}；SVG 数量：${component.svgCount}${component.sharedStyle ? `；共享样式：${component.sharedStyle}` : ''}`,
        `来源：components/catalog.json；格式：${catalog.format}`,
      ].join('\n'),
      metadata: {
        ...plain(component),
        importedSource: catalog.source,
        sourcePath: sourcePath(catalogPath),
      },
    });
  }
  return {
    key: 'components',
    title: '东航官网组件样式及代码包',
    note: '从 components 目录导入组件契约、demo 样例、VISUAL.md、说明、令牌和企业原始导出索引',
    entries,
  };
}

interface ComponentEntry {
  readonly id: string;
  readonly name: string;
  readonly role: string;
  readonly anatomy: readonly string[];
  readonly states: readonly string[];
  readonly keyboard: string;
  readonly rules: readonly string[];
  readonly demo: string;
  readonly check: { readonly style: string; readonly script?: string };
  readonly files: Readonly<Record<string, string>>;
}

async function buildOfficialHomeBundle(): Promise<KnowledgeBundle> {
  const homeRoot = join(designRoot, 'references/official-home');
  const readmePath = join(homeRoot, 'README.md');
  const manifestPath = join(homeRoot, 'manifest.json');
  const [readme, manifest] = await Promise.all([
    text(readmePath),
    json<{
      source: string;
      purpose: string;
      entry: string;
      hero: string;
      banner: string;
      excluded: string;
      limitations: string[];
      assets: { path: string; bytes: number; sha256: string }[];
    }>(manifestPath),
  ]);
  const entries: BundleEntry[] = [
    {
      code: 'HOME-README',
      title: '官网首页本地参考包说明',
      kind: 'general',
      content: readme.trim(),
      metadata: {
        sourcePath: sourcePath(readmePath),
        entry: `config/design-systems/eastern/references/official-home/${manifest.entry}`,
      },
    },
    {
      code: 'HOME-MANIFEST',
      title: '官网首页参考包素材清单',
      kind: 'general',
      content: [
        `来源：${manifest.source}`,
        `用途：${manifest.purpose}`,
        `入口：${manifest.entry}`,
        `首屏：${manifest.hero}`,
        `公告横幅：${manifest.banner}`,
        `排除：${manifest.excluded}`,
        `限制：${manifest.limitations.join(' ')}`,
        `资源数量：${manifest.assets.length}（每项含路径、字节数和 SHA-256）`,
      ].join('\n'),
      metadata: {
        sourcePath: sourcePath(manifestPath),
        assetCount: manifest.assets.length,
        hero: manifest.hero,
        banner: manifest.banner,
        assets: plain(manifest.assets),
      },
    },
    {
      code: 'HOME-HERO',
      title: '官网参考 · 上海城市首屏',
      kind: 'example',
      content:
        '首屏参考素材：上海城市首屏。图片已包含主标题，使用时避免重复叠加同一标题；仅作视觉还原参考，不代表当前官网实时状态。',
      metadata: {
        asset: manifest.hero,
        sourcePath: sourcePath(join(homeRoot, manifest.hero)),
        manifestPath: sourcePath(manifestPath),
      },
    },
    {
      code: 'HOME-BANNER',
      title: '官网参考 · 提示横幅',
      kind: 'example',
      content: '官网保存页中的提示横幅，属于临时内容、可关闭，不应直接当作永久业务模块。',
      metadata: {
        asset: manifest.banner,
        sourcePath: sourcePath(join(homeRoot, manifest.banner)),
        manifestPath: sourcePath(manifestPath),
      },
    },
  ];
  return {
    key: 'official-home',
    title: '东航官网首页参考包',
    note: '导入官网静态参考包的说明、素材清单与首屏/横幅说明；不把 1.4MB HTML 原文作为检索条目',
    entries,
  };
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  const dryRun = args.has('--dry-run');
  const publish = args.has('--publish');
  const bundles = await Promise.all([
    buildBrandBundle(),
    buildComponentsBundle(),
    buildOfficialHomeBundle(),
  ]);
  await mkdir(outDir, { recursive: true });
  for (const bundle of bundles) {
    const path = join(outDir, `${bundle.key}.json`);
    const payload = {
      title: bundle.title,
      entries: bundle.entries,
    };
    await writeFile(path, JSON.stringify(payload, null, 2), 'utf8');
    console.log(`${bundle.key}: ${bundle.entries.length} entries -> ${relative(root, path)}`);
  }
  const sampled = bundles.map((bundle) => ({
    key: bundle.key,
    title: bundle.title,
    entries: bundle.entries.length,
    bytes: Buffer.byteLength(JSON.stringify(bundle.entries)),
  }));
  console.log(JSON.stringify(sampled, null, 2));
  if (dryRun) return;
  const databaseUrl =
    process.env.RENDERING_KNOWLEDGE_DATABASE_URL?.trim() ?? process.env.DATABASE_URL?.trim();
  if (!databaseUrl)
    throw new Error('缺少 RENDERING_KNOWLEDGE_DATABASE_URL 或 DATABASE_URL，无法导入知识库');
  const embedder: KnowledgeEmbedder | undefined = embeddingFromEnv();
  if (embedder === undefined)
    throw new Error('缺少 RENDERING_EMBEDDING_URL / RENDERING_EMBEDDING_MODEL，无法生成向量');
  const service = await createKnowledgeService({
    rootDir: root,
    databaseUrl,
    embedder,
  });
  try {
    const existingByTitle = new Map(
      (await service.list()).map((source) => [source.title, source.id]),
    );
    const results = [];
    for (const bundle of bundles) {
      const bytes = new Uint8Array(Buffer.from(await readFile(join(outDir, `${bundle.key}.json`))));
      const existingSourceId = existingByTitle.get(bundle.title);
      const detail = await service.importDocument({
        name: `${bundle.key}.json`,
        bytes,
        title: bundle.title,
        project: null,
        note: bundle.note,
        publish,
        createdBy: 'system:design-knowledge-import',
        ...(existingSourceId === undefined ? {} : { sourceId: existingSourceId }),
      });
      const selectedVersion = detail.publishedVersion ?? detail.latestVersion;
      results.push({
        key: bundle.key,
        sourceId: detail.id,
        version: selectedVersion?.version,
        versionId: selectedVersion?.id,
        status: selectedVersion?.status,
        entries: selectedVersion?.entries,
      });
      console.log(
        `imported ${bundle.title}: v${selectedVersion?.version} ${selectedVersion?.status} (${selectedVersion?.entries} entries)`,
      );
    }
    await writeFile(
      join(outDir, 'import-result.json'),
      JSON.stringify(
        {
          importedAt: new Date().toISOString(),
          published: publish,
          embeddingModel: embedder.model,
          results,
        },
        null,
        2,
      ),
      'utf8',
    );
  } finally {
    await service.close();
  }
}

await main();
