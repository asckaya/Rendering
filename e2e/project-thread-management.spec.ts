import { expect, type Page, test } from '@playwright/test';
import type { ProjectInfo, RunRecord } from '../apps/web/src/types';

async function mockManagement(page: Page) {
  const state: {
    projects: ProjectInfo[];
    runs: (RunRecord & {
      threadId: string;
      threadInput: string;
      threadTitle: string;
    })[];
    patches: { path: string; body: Record<string, unknown> }[];
    deletes: string[];
  } = {
    projects: [
      {
        slug: 'alpha',
        name: 'Alpha',
        pinned: false,
        updatedAt: '2026-01-02T00:00:00.000Z',
        runs: 1,
      },
    ],
    runs: [
      {
        id: 'root-run',
        threadId: 'root-run',
        threadInput: '首页改版',
        threadTitle: '首页改版',
        project: 'alpha',
        userId: 'default',
        workflow: 'page',
        input: '首页改版',
        status: 'done',
        startedAt: Date.now(),
        endedAt: Date.now(),
        durationMs: 1000,
        error: null,
        summary: null,
      },
    ],
    patches: [],
    deletes: [],
  };

  await page.addInitScript(() => localStorage.setItem('rendering.v1.language', 'zh-CN'));
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    if (method === 'PATCH' && path.startsWith('/api/')) {
      const id = decodeURIComponent(path.split('/').at(-1) ?? '');
      const body = request.postDataJSON() as Record<string, unknown>;
      state.patches.push({ path, body });
      if (path.startsWith('/api/projects/')) {
        state.projects = state.projects.map((project) =>
          project.slug === id
            ? {
                ...project,
                name: typeof body.name === 'string' ? body.name : project.name,
                pinned: typeof body.pinned === 'boolean' ? body.pinned : project.pinned,
              }
            : project,
        );
        await route.fulfill({ json: state.projects[0] });
        return;
      }
      state.runs = state.runs.map((run) =>
        run.threadId === id
          ? {
              ...run,
              ...(typeof body.title === 'string' ? { threadTitle: body.title } : {}),
              ...(typeof body.pinned === 'boolean' ? { threadPinned: body.pinned } : {}),
            }
          : run,
      );
      await route.fulfill({
        json: {
          id,
          title: typeof body.title === 'string' ? body.title : (state.runs[0]?.threadTitle ?? null),
          pinned: body.pinned === true,
        },
      });
      return;
    }
    if (method === 'DELETE') {
      state.deletes.push(path);
      if (path.startsWith('/api/projects/')) {
        state.projects = [];
        state.runs = [];
      } else {
        state.runs = [];
      }
      await route.fulfill({ json: { runs: 1 } });
      return;
    }
    const data: Record<string, unknown> = {
      '/api/session': { token: 'test', user: { id: 'default' } },
      '/api/health': { ok: true, skills: 0 },
      '/api/runs': { runs: state.runs },
      '/api/runs/active': { runs: [] },
      '/api/runs/root-run': { record: state.runs[0], events: [] },
      '/api/projects': { projects: state.projects },
      '/api/library/evolution/dispatch': { kind: 'page' },
      '/api/experts': { experts: [] },
      '/api/skills': { skills: [] },
      '/api/workflows': { workflows: [] },
      '/api/themes': { themes: [] },
    };
    await route.fulfill(path in data ? { json: data[path] } : { status: 503 });
  });

  await page.goto('/');
  return state;
}

test('renames, pins and deletes projects and conversations from the sidebar', async ({ page }) => {
  const state = await mockManagement(page);
  await expect(page.getByRole('button', { name: /Alpha/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /首页改版/ })).toBeVisible();
  await page.screenshot({ path: 'design/qa/project-thread-management-sidebar.png' });

  await page.getByRole('button', { name: '项目操作' }).click();
  await page.getByRole('button', { name: '重命名', exact: true }).click();
  const name = page.getByLabel('名称');
  await expect(name).toHaveValue('Alpha');
  await expect(page.locator('dialog')).toHaveCSS('opacity', '1');
  await page.screenshot({ path: 'design/qa/project-thread-management-rename.png' });
  await name.fill('Beta');
  await page.getByRole('button', { name: '保存' }).click();
  await expect
    .poll(() => state.patches.at(-1))
    .toMatchObject({
      path: '/api/projects/alpha',
      body: { name: 'Beta' },
    });
  await expect(page.getByRole('button', { name: /Beta/ })).toBeVisible();

  await page.getByRole('button', { name: '项目操作' }).click();
  await page.getByRole('button', { name: '置顶', exact: true }).click();
  await expect.poll(() => state.patches.at(-1)?.body).toEqual({ pinned: true });

  await page.getByRole('button', { name: '对话操作' }).click();
  await page.getByRole('button', { name: '重命名', exact: true }).click();
  const threadName = page.getByLabel('名称');
  await expect(threadName).toHaveValue('首页改版');
  await threadName.fill('新的标题');
  await page.getByRole('button', { name: '保存' }).click();
  await expect
    .poll(() => state.patches.at(-1))
    .toMatchObject({
      path: '/api/threads/root-run',
      body: { title: '新的标题' },
    });
  await expect(page.getByRole('button', { name: /新的标题/ })).toBeVisible();

  await page.getByRole('button', { name: '对话操作' }).click();
  await page.getByRole('button', { name: '删除', exact: true }).click();
  await expect(
    page.getByText('运行或等待中的任务会先停止。这条对话的全部轮次和产物会被永久删除，无法恢复。'),
  ).toBeVisible();
  await page.getByRole('button', { name: '删除', exact: true }).click();
  await expect.poll(() => state.deletes).toContain('/api/threads/root-run');
  await expect(page.getByRole('button', { name: /新的标题/ })).toHaveCount(0);

  await page.getByRole('button', { name: '项目操作' }).click();
  await page.getByRole('button', { name: '删除', exact: true }).click();
  await page.getByRole('button', { name: '删除', exact: true }).click();
  await expect.poll(() => state.deletes).toContain('/api/projects/alpha');
  await expect(page.getByRole('button', { name: /Beta/ })).toHaveCount(0);
  await page.screenshot({ path: 'design/qa/project-thread-management.png' });
});

test('fits the project actions and rename dialog in the mobile drawer', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockManagement(page);
  // A compact viewport always renders the trigger; waiting for it is the deterministic
  // form of "open the drawer if it is closed".
  const expand = page.getByRole('button', { name: /展开侧栏/ });
  await expect(expand).toBeVisible();
  await expand.click();
  await page.getByRole('button', { name: '项目操作' }).click();
  await page.screenshot({ path: 'design/qa/project-thread-management-mobile-menu.png' });
  await page.getByRole('button', { name: '重命名', exact: true }).click();
  const dialog = page.locator('dialog');
  await expect(page.getByLabel('名称')).toHaveValue('Alpha');
  await expect(dialog).toHaveCSS('opacity', '1');
  const box = await dialog.boundingBox();
  expect(box).not.toBeNull();
  expect(box?.width ?? 0).toBeLessThanOrEqual(390);
  await page.screenshot({ path: 'design/qa/project-thread-management-mobile.png' });
});
