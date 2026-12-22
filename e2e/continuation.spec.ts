import { expect, test } from '@playwright/test';
import type { RunView } from '../apps/web/src/types';

test('uploads a reference and continues in the same conversation across refresh', async ({
  page,
}) => {
  const attachment = {
    id: '00000000-0000-4000-8000-000000000001',
    name: 'reference.html',
    bytes: 42,
    type: '.html',
    characters: 12,
  };
  const root: RunView = {
    record: {
      id: 'original',
      threadId: 'original',
      threadInput: '原始页面',
      input: '原始页面',
      project: 'default',
      userId: 'default',
      workflow: 'page',
      status: 'done',
      startedAt: Date.now(),
      endedAt: Date.now(),
      durationMs: 1000,
      error: null,
      summary: null,
    },
    events: [],
    conversation: {
      task: {},
      turns: [{ id: 'original', input: '原始页面', answers: ['保留查询面板'] }],
    },
  };
  let current = root;
  let submitted = false;
  await page.addInitScript(() => localStorage.setItem('rendering.v1.language', 'zh-CN'));
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/attachments' && route.request().method() === 'POST') {
      expect(route.request().postDataJSON().name).toBe('reference.html');
      await route.fulfill({ status: 201, json: attachment });
      return;
    }
    if (path === '/api/runs' && route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      expect(body.options.parentRunId).toBe('original');
      expect(body.options.attachmentIds).toEqual([attachment.id]);
      expect(body.options.conversation).not.toBe('new');
      submitted = true;
      current = {
        record: { ...root.record, id: 'revision', input: body.input, startedAt: Date.now() },
        events: [],
        conversation: {
          task: { attachmentIds: [attachment.id] },
          parentRunId: 'original',
          turns: [
            ...(root.conversation?.turns ?? []),
            { id: 'revision', input: body.input, answers: [] },
          ],
        },
      };
      const events = [
        { type: 'run:id', id: 'revision' },
        { type: 'run:memory', ...current.conversation },
        { type: 'run:done', ms: 50, files: [] },
        { type: 'result', id: 'revision', files: [] },
      ];
      await route.fulfill({
        contentType: 'text/event-stream',
        body: events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''),
      });
      return;
    }
    const data: Record<string, unknown> = {
      '/api/session': { token: 'test', user: { id: 'default' } },
      '/api/health': { ok: true, skills: 0 },
      '/api/runs': { runs: submitted ? [current.record, root.record] : [root.record] },
      '/api/runs/active': { runs: [] },
      '/api/projects': { projects: [] },
      '/api/runs/original': root,
      '/api/runs/revision': current,
      [`/api/attachments/${attachment.id}`]: attachment,
      '/api/library/evolution/dispatch': { kind: 'page' },
      '/api/experts': { experts: [] },
      '/api/skills': { skills: [] },
      '/api/workflows': { workflows: [] },
      '/api/themes': { themes: [] },
    };
    await route.fulfill(path in data ? { json: data[path] } : { status: 503 });
  });
  await page.goto('/');
  await page.getByRole('button', { name: /原始页面/ }).click();
  await page.locator('input[type="file"]').setInputFiles({
    name: 'reference.html',
    mimeType: 'text/html',
    buffer: Buffer.from('<h1>补充参考布局</h1>'),
  });
  await expect(page.getByTitle('reference.html', { exact: true })).toBeVisible();
  await page.getByRole('textbox', { name: '设计需求' }).fill('在原网页上把背景改柔和，其他保持');
  await page.getByRole('textbox', { name: '设计需求' }).press('Control+Enter');
  await expect.poll(() => submitted).toBe(true);
  await expect(page.getByText('第 1 轮需求与补充', { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: /原始页面/ })).toHaveCount(1);
  await page.reload();
  await expect(page.getByText('第 1 轮需求与补充', { exact: false })).toBeVisible();
  await expect(page.getByTitle('reference.html', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /原始页面/ })).toHaveCount(1);
  await page.screenshot({ path: 'design/qa/continuation-with-attachment.png' });
});
