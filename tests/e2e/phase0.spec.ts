import { expect, test } from '@playwright/test';

test('Phase 0 smoke: landing page shows Core Ready and /docs renders Swagger UI', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto('/');
  await expect(page.getByText('SuperPay', { exact: true })).toBeVisible();
  await expect(page.getByText('Core Ready')).toBeVisible({ timeout: 10_000 });

  await page.goto('http://localhost:4000/docs');
  await expect(page.getByText('SuperPay API')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('/ready')).toBeVisible();

  expect(errors).toEqual([]);
});
