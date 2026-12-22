import { expect, test } from '@playwright/test';
import type { RunView } from '../apps/web/src/types';

test('refreshes an in-progress static HTML preview and live design docs', async ({ page }) => {
  const startedAt = Date.now();
  const view: RunView = {
    record: {
      id: 'live-preview',
      project: 'default',
      userId: 'default',
      workflow: 'solo',
      input: '实时预览验证',
      status: 'running',
      startedAt,
      endedAt: null,
      durationMs: null,
      error: null,
      summary: null,
    },
    events: [{ type: 'step:start', step: 'implement', title: '生成页面' }],
  };
  let hasFiles = false;
  let version = 1;
  let manifestCalls = 0;
  await page.addInitScript(() => {
    localStorage.setItem('rendering.v1.language', 'zh-CN');
    localStorage.setItem('rendering.v1.theme', JSON.stringify('dark'));
  });
  await page.route('**/api/**', async (route) => {
    const requestUrl = new URL(route.request().url());
    const path = decodeURIComponent(requestUrl.pathname);
    if (path === '/api/runs/live-preview/artifacts') {
      manifestCalls++;
      await route.fulfill(
        hasFiles
          ? {
              json: {
                available: true,
                live: true,
                previewEntry: 'page.html',
                previewUrl: '/api/preview/live-preview/page.html',
                artifacts: [
                  {
                    name: 'page.html',
                    kind: 'html',
                    mime: 'text/html',
                    bytes: 100 + version,
                    mtime: 1000 + version,
                    runId: 'live-preview',
                  },
                  {
                    name: 'design/ui.md',
                    kind: 'markdown',
                    mime: 'text/markdown',
                    bytes: 20,
                    mtime: 900,
                    runId: 'live-preview',
                  },
                ],
              },
            }
          : {
              json: {
                available: false,
                live: true,
                artifacts: [],
                code: 'GENERATING',
                reason: '页面仍在生成，文件写出后会实时更新。',
              },
            },
      );
      return;
    }
    if (path === '/api/runs/live-preview/artifacts/page.html') {
      await route.fulfill({
        headers: { 'content-type': 'text/html; charset=utf-8' },
        body: `<h1>第${version === 1 ? '一' : '二'}版实时</h1>`,
      });
      return;
    }
    if (path === '/api/runs/live-preview/artifacts/design/ui.md') {
      await route.fulfill({
        headers: { 'content-type': 'text/markdown; charset=utf-8' },
        body: '# 实时 UI 方案',
      });
      return;
    }
    if (path === '/api/preview/live-preview/page.html') {
      await route.fulfill({
        headers: { 'content-type': 'text/html; charset=utf-8' },
        body: `<!doctype html><html><body><h1>第${version === 1 ? '一' : '二'}版实时</h1></body></html>`,
      });
      return;
    }
    const data: Record<string, unknown> = {
      '/api/session': { token: 'test', user: { id: 'default' } },
      '/api/health': { ok: true, skills: 0 },
      '/api/runs': { runs: [view.record] },
      '/api/runs/active': { runs: [view.record] },
      '/api/projects': { projects: [] },
      '/api/runs/live-preview': view,
      '/api/experts': { experts: [] },
      '/api/skills': { skills: [] },
      '/api/workflows': { workflows: [] },
      '/api/themes': { themes: [] },
    };
    await route.fulfill(path in data ? { json: data[path] } : { status: 503 });
  });

  await page.goto('/');
  await page.getByRole('button', { name: /实时预览验证/ }).click();
  await page.getByRole('radio', { name: '预览' }).click();
  await expect(page.getByText('实时预览 · 正在读取已生成文件，更新后会自动刷新。')).toBeVisible();
  await expect(page.getByText('页面仍在生成，文件写出后会实时更新。')).toBeVisible();

  hasFiles = true;
  const currentFrame = page.frameLocator('iframe:not([aria-hidden="true"])');
  await expect(currentFrame.getByText('第一版实时')).toBeVisible({ timeout: 10000 });

  await page.getByRole('tab', { name: 'design/ui.md' }).click();
  await expect(page.getByText('实时 UI 方案', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: '页面预览' }).click();
  await expect(currentFrame.getByText('第一版实时')).toBeVisible({ timeout: 10000 });

  version = 2;
  await expect(currentFrame.getByText('第二版实时')).toBeVisible({ timeout: 10000 });
  await expect.poll(() => manifestCalls).toBeGreaterThanOrEqual(2);
  await page.screenshot({ path: 'design/qa/live-preview-desktop-dark.png' });
});
