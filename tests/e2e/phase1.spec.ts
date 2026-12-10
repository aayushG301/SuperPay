import { expect, test } from '@playwright/test';

test('Phase 1 E2E: user login, send money, view receipt, and admin top-up', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  // 1. User login (Aarav Sharma: +919876543210, pin: 246813, txn_pin: 357924)
  await page.goto('/login');
  await page.getByLabel('Phone number').fill('+919876543210');
  await page.getByLabel('6-digit Login PIN').fill('246813');
  await page.getByRole('button', { name: 'Sign in' }).click();

  await expect(page).toHaveURL(/\/dashboard/);
  await expect(page.getByText('Available balance')).toBeVisible();
  await expect(page.getByText('₹23,750')).toBeVisible();

  // 2. Send ₹250 to Diya Patel (+919876543211)
  await page.getByRole('link', { name: /Send money/i }).click();
  await expect(page).toHaveURL(/\/send/);

  await page.getByLabel('Recipient phone number').fill('9876543211');
  await page.getByRole('button', { name: 'Find recipient' }).click();
  await expect(page.getByText('Diya Patel')).toBeVisible();

  await page.getByLabel(/Amount/i).fill('250');
  await page.getByLabel(/Note/i).fill('E2E coffee');
  await page.getByRole('button', { name: 'Review payment' }).click();

  await page.getByLabel(/Transaction PIN/i).fill('357924');
  await page.getByRole('button', { name: /Pay ₹250/i }).click();

  await expect(page.getByText('SUCCESSFUL', { exact: true })).toBeVisible({ timeout: 10_000 });
  await page.getByRole('link', { name: 'View receipt' }).click();
  await expect(page).toHaveURL(/\/history\/[0-9a-f-]+/);
  await expect(page.getByText('Status timeline')).toBeVisible();
  await expect(page.getByText('PENDING → SUCCESSFUL')).toBeVisible();

  // Sign out
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login/);

  // 3. Admin login (+919000000000, pin: 847291, txn_pin: 592841)
  await page.getByLabel('Phone number').fill('+919000000000');
  await page.getByLabel('6-digit Login PIN').fill('847291');
  await page.getByRole('button', { name: 'Sign in' }).click();

  await expect(page).toHaveURL(/\/admin/);
  await expect(page.getByText('Money in circulation')).toBeVisible();
  await expect(page.getByText('₹69,000', { exact: true })).toBeVisible();

  // Issue ₹1,000 top-up to Rohan Kulkarni
  await page.getByRole('link', { name: /Issue top-up/i }).click();
  await expect(page).toHaveURL(/\/admin\/top-up/);

  const select = page.getByLabel('Target account');
  const rohanOption = await select
    .locator('option', { hasText: 'Rohan Kulkarni' })
    .getAttribute('value');
  if (!rohanOption) throw new Error('Rohan Kulkarni option missing');
  await select.selectOption(rohanOption);

  await page.getByLabel(/Amount/i).fill('1000');
  await page.getByLabel(/Admin Transaction PIN/i).fill('592841');
  await page.getByRole('button', { name: 'Issue top-up' }).click();

  await expect(page.getByText(/Successfully issued ₹1,000/i)).toBeVisible({ timeout: 10_000 });

  // Verify updated circulation = ₹70,000
  await page.goto('/admin');
  await expect(page.getByText('₹70,000', { exact: true })).toBeVisible();

  expect(errors).toEqual([]);
});
