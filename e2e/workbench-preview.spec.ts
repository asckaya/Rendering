import { expect, test } from '@playwright/test';

test('demo delivery renders in the workbench and supports element feedback', async ({ page }) => {
  await page.route(/\/api\/(session|health)$/, (route) => route.fulfill({ status: 503 }));
  await page.addInitScript(() => {
    if (window === window.top) localStorage.setItem('rendering.v1.language', 'zh-CN');
  });
  await page.goto('/?demo=1');

  const preview = page.frameLocator('iframe[title="生成页面预览"]');
  const heading = preview.getByRole('heading', { name: /每一次出发/ });
  await expect(heading).toBeVisible();

  await page.getByRole('button', { name: '手机 (375×812)' }).click();
  await expect(page.locator('iframe[title="生成页面预览"]')).toHaveCSS('width', '375px');
  await page.getByRole('button', { name: '桌面端 (1440×900)' }).click();

  await page.getByRole('button', { name: '圈选反馈' }).click();
  await preview.getByRole('button', { name: /探索春日目的地/ }).focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await page.getByPlaceholder('描述这一处的具体修改意见…').fill('调整导航间距，保留品牌主色');
  await page.getByRole('button', { name: '加入任务需求' }).click();
  await expect(page.getByText('调整导航间距，保留品牌主色', { exact: true })).toBeVisible();
});
