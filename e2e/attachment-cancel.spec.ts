import { expect, test } from '@playwright/test';

test('removes attachments during upload and cancels without restoring removed files', async ({
  page,
}) => {
  const id = '00000000-0000-4000-8000-000000000001';
  const existing = {
    id,
    name: 'old.html',
    bytes: 20,
    type: '.html',
    characters: 6,
    preview: '原始附件内容',
  };
  const view = {
    record: {
      id: 'edit',
      project: 'default',
      userId: 'default',
      workflow: 'page',
      input: '附件测试',
      status: 'done' as const,
      startedAt: Date.now(),
      endedAt: Date.now(),
      durationMs: 1000,
      error: null,
      summary: null,
    },
    events: [],
    conversation: {
      task: { attachmentIds: [id] },
      turns: [{ id: 'edit', input: '附件测试', answers: [] }],
    },
  };
  let started = false;
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.addInitScript(() => localStorage.setItem('rendering.v1.language', 'zh-CN'));
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/attachments' && route.request().method() === 'POST') {
      started = true;
      await gate;
      await route.fulfill({
        json: { ...existing, id: '00000000-0000-4000-8000-000000000002', name: 'new.html' },
      });
      return;
    }
    const responses: Record<string, unknown> = {
      '/api/session': { token: 'test', user: { id: 'default' } },
      '/api/health': { ok: true, skills: 0 },
      '/api/runs': { runs: [view.record] },
      '/api/runs/active': { runs: [] },
      '/api/projects': { projects: [] },
      '/api/runs/edit': view,
      [`/api/attachments/${id}`]: existing,
      '/api/experts': { experts: [] },
      '/api/skills': { skills: [] },
      '/api/workflows': { workflows: [] },
      '/api/themes': { themes: [] },
    };
    await route.fulfill(path in responses ? { json: responses[path] } : { status: 503 });
  });
  await page.goto('/');
  await page.getByRole('button', { name: /附件测试/ }).click();
  await expect(page.getByText('已解析 6 字符', { exact: false })).toBeVisible();
  await page.getByText('查看解析内容', { exact: true }).click();
  await expect(page.getByText('原始附件内容', { exact: true })).toBeVisible();
  await page.locator('input[type="file"]').setInputFiles({
    name: 'new.html',
    mimeType: 'text/html',
    buffer: Buffer.from('<h1>new</h1>'),
  });
  await expect.poll(() => started).toBe(true);
  await page.getByRole('button', { name: '移除附件 old.html', exact: true }).click();
  await expect(page.getByTitle('old.html', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '取消上传', exact: true }).click();
  await expect(page.getByText('已取消上传，未加入本轮需求', { exact: true })).toBeVisible();
  release();
  await expect(page.getByRole('button', { name: '添加附件', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: /移除附件/ })).toHaveCount(0);
});

test('clears an attachment read error after retry and after removing the failed file', async ({
  page,
}) => {
  const saved = {
    id: '00000000-0000-4000-8000-000000000003',
    name: 'reference.html',
    bytes: 30,
    type: '.html',
    characters: 8,
    preview: '上传参考内容',
  };
  let invalidMetadata = true;
  await page.addInitScript(() => localStorage.setItem('rendering.v1.language', 'zh-CN'));
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/attachments') return route.fulfill({ status: 201, json: saved });
    if (path === `/api/attachments/${saved.id}`)
      return route.fulfill(
        invalidMetadata
          ? { contentType: 'text/html', body: '<!doctype html><div id="root"></div>' }
          : { json: saved },
      );
    const responses: Record<string, unknown> = {
      '/api/session': { token: 'test', user: { id: 'default' } },
      '/api/health': { ok: true, skills: 0 },
      '/api/runs': { runs: [] },
      '/api/runs/active': { runs: [] },
      '/api/projects': { projects: [] },
      '/api/experts': { experts: [] },
      '/api/skills': { skills: [] },
      '/api/workflows': { workflows: [] },
      '/api/themes': { themes: [] },
    };
    await route.fulfill(path in responses ? { json: responses[path] } : { status: 503 });
  });
  await page.goto('/');
  const upload = () =>
    page.locator('input[type="file"]').setInputFiles({
      name: 'reference.html',
      mimeType: 'text/html',
      buffer: Buffer.from('<h1>参考内容</h1>'),
    });
  await upload();
  await expect(page.getByRole('alert')).toContainText('附件接口返回了无效内容');
  invalidMetadata = false;
  await page.getByRole('button', { name: '重新读取附件信息', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByText('已解析 8 字符', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: '移除附件 reference.html', exact: true }).click();
  invalidMetadata = true;
  await upload();
  await expect(page.getByRole('alert')).toContainText('附件接口返回了无效内容');
  await page.getByRole('button', { name: '移除附件 reference.html', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '重新读取附件信息', exact: true })).toHaveCount(0);
});
