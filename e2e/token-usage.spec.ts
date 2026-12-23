import { expect, test } from '@playwright/test';
import type { RunView } from '../apps/web/src/types';

test('shows run and per-activity token usage with a keyboard-operable breakdown', async ({
  page,
}) => {
  const startedAt = Date.now() - 15000;
  const failedTurn = {
    type: 'agent:turn',
    step: 'implement',
    stopReason: 'error',
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    cacheWrite1h: 0,
    reasoning: 0,
    imageOutput: 0,
    totalTokens: 0,
  } as const;
  const view: RunView = {
    record: {
      id: 'token-usage',
      project: 'default',
      userId: 'default',
      workflow: 'page',
      input: 'Token 用量验证',
      status: 'done',
      startedAt,
      endedAt: startedAt + 15000,
      durationMs: 15000,
      error: null,
      summary: null,
      usage: {
        calls: 4,
        input: 120000,
        output: 25000,
        cacheRead: 500000,
        cacheWrite: 0,
        cacheWrite1h: 0,
        reasoning: 6000,
        imageOutput: 0,
        totalTokens: 645000,
      },
    },
    events: [
      { type: 'step:start', step: 'implement', title: '生成页面' },
      failedTurn,
      { type: 'agent:retry', step: 'implement', retry: 1, maxRetries: 5, delayMs: 2000 },
      failedTurn,
      { type: 'agent:compaction', step: 'implement', reason: 'overflow', phase: 'started' },
      {
        type: 'agent:compaction',
        step: 'implement',
        reason: 'overflow',
        phase: 'completed',
        tokensBefore: 220000,
        estimatedTokensAfter: 35000,
        willRetry: true,
      },
      { type: 'agent:thinking', step: 'implement', text: '先梳理首页信息架构' },
      {
        type: 'agent:turn',
        step: 'implement',
        stopReason: 'toolUse',
        model: 'luban/Qwen3.8-27B',
        provider: 'llab',
        input: 100000,
        output: 20000,
        cacheRead: 400000,
        cacheWrite: 0,
        cacheWrite1h: 0,
        reasoning: 5000,
        imageOutput: 0,
        totalTokens: 520000,
        thinking: '先梳理首页信息架构',
        text: '开始读取项目说明',
      },
      {
        type: 'agent:tool',
        step: 'implement',
        name: 'read',
        callId: 'read-1',
        phase: 'started',
        startedAt: startedAt + 1000,
        target: 'brief.md',
        input: '{"path":"brief.md"}',
      },
      {
        type: 'agent:tool',
        step: 'implement',
        name: 'read',
        callId: 'read-1',
        phase: 'completed',
        startedAt: startedAt + 1000,
        durationMs: 30,
        target: 'brief.md',
        ok: true,
        input: '{"path":"brief.md"}',
        output: '# 东航首页需求',
      },
      { type: 'step:done', step: 'implement', ms: 12345 },
      { type: 'step:start', step: 'review', title: '专家复核' },
      {
        type: 'agent:turn',
        step: 'review',
        stopReason: 'stop',
        model: 'luban/Qwen3.8-27B',
        provider: 'llab',
        input: 20000,
        output: 5000,
        cacheRead: 100000,
        cacheWrite: 0,
        cacheWrite1h: 0,
        reasoning: 1000,
        imageOutput: 0,
        totalTokens: 125000,
      },
      { type: 'step:done', step: 'review', ms: 2345 },
    ],
  };
  await page.addInitScript(() => {
    localStorage.setItem('rendering.v1.language', 'zh-CN');
  });
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const data: Record<string, unknown> = {
      '/api/session': { token: 'test', user: { id: 'default' } },
      '/api/health': { ok: true, skills: 0 },
      '/api/runs': { runs: [view.record] },
      '/api/runs/active': { runs: [] },
      '/api/projects': { projects: [] },
      '/api/runs/token-usage': view,
      '/api/experts': { experts: [] },
      '/api/skills': { skills: [] },
      '/api/workflows': { workflows: [] },
      '/api/themes': { themes: [] },
    };
    await route.fulfill(path in data ? { json: data[path] } : { status: 503 });
  });

  await page.goto('/');
  await page.evaluate(() => localStorage.setItem('rendering.v1.theme', JSON.stringify('dark')));
  await page.reload();
  await page.getByRole('button', { name: /Token 用量验证/ }).click();
  await expect(page.getByText('4 次模型调用 · 645,000 Token', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: '全部 2 项' }).click();
  await page.getByText('生成页面代码', { exact: true }).click();
  const stepSummary = page
    .locator('summary')
    .filter({ hasText: 'Token 用量 · 3 次模型调用 · 520,000 Token' });
  await stepSummary.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText('输入 100,000', { exact: true })).toBeVisible();
  await expect(page.getByText('缓存读取 400,000', { exact: true })).toBeVisible();
  const roundsSummary = page.locator('summary').filter({ hasText: '3 轮详情' }).first();
  await expect(roundsSummary).toBeVisible();
  await expect(page.getByText('先梳理首页信息架构', { exact: true })).not.toBeVisible();
  await roundsSummary.click();
  await expect(page.getByText(/第 1\/5 次重试.*等待 2 秒/)).toBeVisible();
  await expect(page.getByText(/已压缩.*220,000 → 35,000/)).toBeVisible();
  const roundSummary = page.locator('summary').filter({ hasText: '第 3 轮' }).first();
  await roundSummary.click();
  await expect(page.getByText('先梳理首页信息架构', { exact: true })).toBeVisible();
  const toolSummary = page.locator('summary').filter({ hasText: 'brief.md' }).first();
  await toolSummary.click();
  await expect(page.getByText('参数', { exact: true })).toBeVisible();
  await expect(page.getByText('# 东航首页需求', { exact: true })).toBeVisible();
  await page.screenshot({ path: 'design/qa/token-usage-desktop-dark.png' });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => localStorage.setItem('rendering.v1.theme', JSON.stringify('light')));
  await page.reload();
  await expect(page.getByText('4 次模型调用 · 645,000 Token', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: '全部 2 项' }).click();
  await page.getByText('生成页面代码', { exact: true }).click();
  const mobileSummary = page
    .locator('summary')
    .filter({ hasText: 'Token 用量 · 3 次模型调用 · 520,000 Token' });
  await mobileSummary.click();
  await expect(page.getByText('输出 20,000', { exact: true })).toBeVisible();
  await roundsSummary.click();
  await roundsSummary.hover();
  await page.mouse.wheel(0, 220);
  await page.getByText(/已压缩.*220,000 → 35,000/).click({ trial: true });
  await expect(page.getByText(/第 1\/5 次重试.*等待 2 秒/)).toBeInViewport();
  await page.screenshot({ path: 'design/qa/token-usage-mobile-light.png' });
});
