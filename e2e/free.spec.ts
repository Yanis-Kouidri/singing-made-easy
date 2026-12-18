import { expect, test } from '@playwright/test';

// The fake microphone sings a steady G2 (see playwright.config.ts).

test.beforeEach(async ({ page }) => {
  await page.goto('./');
  await page.locator('#tab-free').click();
});

test('free singing shows a bare page', async ({ page }) => {
  await expect(page.locator('#tab-free')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#free-intro')).toBeVisible();
  for (const id of ['#voice', '#tolerance', '#listen', '#hold-settings', '#progress-wrap', '#progress-card']) {
    await expect(page.locator(id)).toBeHidden();
  }
  await expect(page.locator('#tuner')).toBeVisible();
});

test('free singing names the sung note', async ({ page }) => {
  await page.locator('#start').click();
  await expect(page.locator('#start')).toHaveText('Arrêter');
  await expect(page.locator('#tab-hold')).toBeDisabled();
  await expect(page.locator('#sung-note')).toHaveText('Sol G2', { timeout: 10_000 });
  await expect(page.locator('#hint')).toHaveText('✓ Pile sur le Sol');
  await expect(page.locator('#tuner-needle')).toBeVisible();

  await page.locator('#start').click();
  await expect(page.locator('#start')).toHaveText('Commencer');
  await expect(page.locator('#tab-hold')).toBeEnabled();
});

test('free singing stays selected after a reload', async ({ page }) => {
  await page.reload();
  await expect(page.locator('#tab-free')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#progress-card')).toBeHidden();
});
