import defaults from '../../../rendering.config.ts';

export { previewHeaders } from '@rendering/backend';

import type { TaskOptions } from '@rendering/backend';
import {
  CAPABILITIES,
  capabilitySummary,
  createRendering,
  createSettingsService,
  createSkillLibraryService,
  loadConfig,
  loadWorkflowSpecs,
  openDatabase,
  projectPreviewKey,
  SqliteRunStore,
} from '@rendering/backend';

export async function startBackend(root: string) {
  const config = await loadConfig({ cwd: root, root, values: defaults });
  const store = new SqliteRunStore(openDatabase(config.databasePath));
  const rendering = await createRendering({ config, store });
  const settings = createSettingsService(rendering);
  const library = createSkillLibraryService(rendering);
  return {
    run: (input: string, project: string, signal: AbortSignal, task: TaskOptions) =>
      rendering.run(input, { project, signal, task }),
    close: async () => {
      await library.close();
      await rendering.close();
    },
    preview: rendering.artifacts.previewResource,
    async request(path: string, body?: Record<string, unknown>, format?: 'text' | 'bytes') {
      const url = new URL(path, 'http://rendering.internal');
      const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
      if (parts[0] === 'library') {
        if (body === undefined && parts[1] === 'installed') return library.list();
        if (body === undefined && parts[1] === 'search')
          return library.search(url.searchParams.get('q') ?? '');
        if (body !== undefined && parts[1] === 'sources') {
          if (typeof body.source !== 'string') throw new Error('请填写技能仓库地址');
          return library.resolve(body.source);
        }
        if (body !== undefined && parts[1] === 'install') return library.install(body);
        if (body !== undefined && parts[1] === 'remove') return library.remove(body);
        throw new Error('不支持的技能库操作');
      }
      if (url.pathname === '/settings')
        return body === undefined ? settings.snapshot() : settings.save(body);
      if (url.pathname === '/settings/credentials' && body !== undefined)
        return settings.credential(body);
      if (body !== undefined) {
        if (parts[0] === 'runs' && parts[1] && parts[2] === 'cancel' && parts.length === 3) {
          if (!rendering.cancel(parts[1]))
            throw new Error('当前服务没有持有这个任务，无法请求停止。');
          return { ok: true };
        }
        if (parts[0] === 'runs' && parts[1] && parts[2] === 'answers') {
          const answers = body.answers;
          if (typeof answers !== 'object' || answers === null || Array.isArray(answers))
            throw new Error('回答必须是对象');
          if (
            !rendering.answer(
              parts[1],
              Object.fromEntries(
                Object.entries(answers).map(([key, value]) => [key, String(value)]),
              ),
            )
          )
            throw new Error('该任务没有待回答的问题');
          return { ok: true };
        }
        throw new Error('不支持的写操作');
      }
      if (url.pathname === '/health') return { ok: true, skills: rendering.skills.length };
      if (url.pathname === '/runs')
        return { runs: rendering.history(Number(url.searchParams.get('limit') ?? 100)) };
      if (url.pathname === '/runs/active') return { runs: rendering.activeRuns() };
      if (parts[0] === 'runs' && parts[1] && parts[2] === 'artifacts') {
        if (parts.length > 3) {
          const data = await rendering.artifacts.readRun(parts[1], parts.slice(3).join('/'));
          return format === 'bytes' ? new Uint8Array(data) : data.toString('utf8');
        }
        const manifest = await rendering.artifacts.runManifest(parts[1]);
        return {
          ...manifest,
          ...(manifest.previewEntry
            ? { previewUrl: `rendering-preview://${parts[1]}/${manifest.previewEntry}` }
            : {}),
        };
      }
      if (parts[0] === 'runs' && parts[1] && parts.length === 2) {
        const view = await rendering.load(parts[1]);
        if (!view) throw new Error('任务不存在');
        return view;
      }
      if (url.pathname === '/experts')
        return {
          experts: rendering.experts.map((expert) => ({ ...expert, model: expert.model ?? null })),
        };
      if (url.pathname === '/skills')
        return {
          skills: rendering.skills.map((skill) => ({
            name: skill.meta.name,
            description: skill.meta.description,
          })),
        };
      if (url.pathname === '/workflows')
        return { workflows: await loadWorkflowSpecs(rendering.workflowDirs) };
      if (url.pathname === '/themes')
        return { themes: rendering.themes.map(({ id, name }) => ({ id, name })) };
      if (url.pathname === '/capabilities')
        return { items: CAPABILITIES, summary: capabilitySummary() };
      if (parts[0] === 'projects' && parts[1] && parts[2] === 'artifacts') {
        if (parts[3]) {
          const data = await rendering.artifacts.readProject(parts[1], parts.slice(3).join('/'));
          return format === 'bytes' ? new Uint8Array(data) : data.toString('utf8');
        }
        const manifest = await rendering.artifacts.projectManifest(parts[1]);
        return {
          ...manifest,
          ...(manifest.previewEntry
            ? {
                previewUrl: `rendering-preview://project-${projectPreviewKey(parts[1])}/${manifest.previewEntry}`,
              }
            : {}),
        };
      }
      throw new Error('不支持的操作');
    },
  };
}
