import { expect, test } from '@playwright/test';
import type { RunView } from '../apps/web/src/types';

test('shows a waiting tool before completion and keeps one call after refresh', async ({
  page,
}) => {
  const view: RunView = {
    record: {
      id: 'tool-progress',
      project: 'default',
      userId: 'default',
      workflow: 'page',
      input: '工具等待状态验证',
      status: 'running',
      startedAt: Date.now(),
      endedAt: null,
      durationMs: null,
      error: null,
      summary: null,
    },
    events: [
      { type: 'step:start', step: 'implement', title: '生成页面' },
      {
        type: 'agent:tool',
        step: 'implement',
        name: 'bash',
        callId: 'search',
        phase: 'started',
        startedAt: Date.now() - 120000,
        target: 'find . -name brief.md',
      },
    ],
  };
  await page.addInitScript(() => {
    localStorage.setItem('rendering.v1.language', 'zh-CN');
    localStorage.setItem('rendering.v1.theme', JSON.stringify('dark'));
  });
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const data: Record<string, unknown> = {
      '/api/session': { token: 'test', user: { id: 'default' } },
      '/api/health': { ok: true, skills: 0 },
      '/api/runs': { runs: [view.record] },
      '/api/runs/active': { runs: [view.record] },
      '/api/projects': { projects: [] },
      '/api/runs/tool-progress': view,
      '/api/experts': { experts: [] },
      '/api/skills': { skills: [] },
      '/api/workflows': { workflows: [] },
      '/api/themes': { themes: [] },
    };
    await route.fulfill(path in data ? { json: data[path] } : { status: 503 });
  });
  await page.goto('/');
  await page.getByRole('button', { name: /工具等待状态验证/ }).click();
  await expect(page.getByText('正在执行：bash', { exact: false })).toBeVisible();
  const warning = page.getByText(
    '工具仍未返回，不代表页面有新进展。你可以停止任务，或继续等待工具返回。',
    { exact: true },
  );
  await expect(warning).toBeVisible();
  await expect(page.getByText('find . -name brief.md', { exact: true }).last()).toBeVisible();
  await page.screenshot({ path: 'design/qa/tool-waiting-desktop-dark.png' });
  await page.setViewportSize({ width: 640, height: 520 });
  await warning.scrollIntoViewIfNeeded();
  await expect(warning).toBeVisible();
  await page.screenshot({ path: 'design/qa/tool-waiting-compact-dark.png' });
  view.events.push({
    type: 'agent:tool',
    step: 'implement',
    name: 'bash',
    callId: 'search',
    phase: 'completed',
    startedAt: Date.now() - 120000,
    durationMs: 120000,
    target: 'find . -name brief.md',
    ok: true,
  });
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.reload();
  await page.getByRole('button', { name: /工具等待状态验证/ }).click();
  await expect(warning).not.toBeVisible();
  await expect(page.getByText('1 次工具调用', { exact: true })).toBeVisible();
  await expect(page.getByText('正在执行：bash', { exact: false })).not.toBeVisible();
});
