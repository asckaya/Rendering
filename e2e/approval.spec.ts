import { expect, test } from '@playwright/test';
import type { RunView } from '../apps/web/src/types';

for (const action of [
  { gate: 'design', button: '确认方案并生成', decision: '确认', notes: '' },
  { gate: 'design', button: '按意见修改方案', decision: '修改方案', notes: '保留需求，调整布局' },
  { gate: 'delivery', button: '接受当前结果并交付', decision: '确认交付', notes: '' },
  { gate: 'delivery', button: '继续修复', decision: '继续修复', notes: '' },
  { gate: 'design', button: '停止任务', decision: '停止', notes: '' },
] as const) {
  test(`paused ${action.gate} approval: ${action.button}`, async ({ page }) => {
    const formId = `${action.gate}-approval-0-pending`;
    const view: RunView = {
      record: {
        id: 'pending-approval',
        project: 'default',
        userId: 'default',
        workflow: 'page',
        input: '等待人工确认的页面',
        status: 'paused',
        startedAt: Date.now(),
        endedAt: null,
        durationMs: null,
        error: null,
        summary: null,
      },
      events: [
        {
          type: 'question:asked',
          formId,
          form: `${action.gate}-approval-0`,
          title: '请确认当前方案',
          questions: [
            {
              id: 'decision',
              label: '输入“确认”继续。当前方案摘要：保留原始需求',
              type: 'text',
              options: [],
              required: true,
            },
            { id: 'notes', label: '补充意见', type: 'text', options: [], required: false },
          ],
        },
      ],
    };
    await page.addInitScript(() => localStorage.setItem('rendering.v1.language', 'zh-CN'));
    await page.route('**/api/**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      const data: Record<string, unknown> = {
        '/api/session': { token: 'test', user: { id: 'default' } },
        '/api/health': { ok: true, skills: 0 },
        '/api/runs': { runs: [view.record] },
        '/api/runs/active': { runs: [] },
        '/api/projects': { projects: [] },
        '/api/runs/pending-approval': view,
        '/api/experts': { experts: [] },
        '/api/skills': { skills: [] },
        '/api/workflows': { workflows: [] },
        '/api/themes': { themes: [] },
      };
      if (path.endsWith('/answers')) {
        const body = route.request().postDataJSON();
        expect(body.formId).toBe(formId);
        expect(body.answers.decision).toBe(action.decision);
        expect(body.answers.notes).toBe(action.notes);
        view.record.status = action.decision === '停止' ? 'cancelled' : 'running';
        view.events.push({ type: 'question:answered', formId, answers: body.answers });
        await route.fulfill({ json: { ok: true } });
        return;
      }
      await route.fulfill(path in data ? { json: data[path] } : { status: 503 });
    });
    await page.goto('/');
    await page.getByRole('button', { name: /等待人工确认的页面/ }).click();
    await page.reload();
    await page.getByRole('button', { name: /等待人工确认的页面/ }).click();
    await expect(page.getByRole('button', { name: action.button, exact: true })).toBeVisible();
    await expect(page.getByText('输入“确认”继续。', { exact: true })).not.toBeVisible();
    if (action.notes)
      await page.getByRole('textbox', { name: '补充意见', exact: true }).fill(action.notes);
    const sent = page.waitForRequest(
      (request) => request.url().endsWith('/answers') && request.method() === 'POST',
    );
    await page.getByRole('button', { name: action.button, exact: true }).click();
    await sent;
    await expect(page.getByText('请确认当前方案', { exact: true })).not.toBeVisible();
  });
}
