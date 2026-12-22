import { expect, type Page } from '@playwright/test';

/** Sings the glide from G2 at the fast tempo, up to its results. */
export async function singGlide(page: Page): Promise<void> {
  await page.goto('./');
  await page.locator('#tab-vocalise').click();
  await page.locator('#pattern').selectOption('glide-fifth');
  await page.locator('#tempo').selectOption('0.6');
  await expect(page.locator('#pattern-notes')).toHaveText('Sol2 ↗ Ré3 ↘ Sol2');
  await page.locator('#start').click();
  await expect(page.locator('#hint')).toContainText('Glisse jusqu’à Ré3', { timeout: 15_000 });
  await expect(page.locator('#vocalise-result')).toBeVisible({ timeout: 15_000 });
}
