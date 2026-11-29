import { expect, test, type Page } from '@playwright/test';

// The fake microphone sings a steady G2 (MIDI 43), the bass range's lowest note.

const tile = (page: Page, midi: number) => page.locator(`.note-tile[data-midi="${midi}"]`);

test.beforeEach(async ({ page }) => {
  await page.goto('./');
});

test('shows every note of the voice range as not practised yet', async ({ page }) => {
  // Bass range: G2 (43) → C4 (60).
  await expect(page.locator('.note-tile')).toHaveCount(18);
  await expect(page.locator('.note-tile[data-level="new"]')).toHaveCount(18);
  await expect(tile(page, 43)).toHaveClass(/is-target/);
  await expect(page.locator('#note-details')).toContainText('Sol2 · Pas encore travaillée');
});

test('a completed exercise updates the note and persists', async ({ page }) => {
  await page.locator('#start').click();
  await expect(page.locator('#hint')).toContainText('Bravo', { timeout: 15_000 });

  // One good attempt is not enough for mastery.
  await expect(tile(page, 43)).toHaveAttribute('data-level', 'learning');
  const details = page.locator('#note-details');
  await expect(details).toContainText('Sol2 · En cours');
  await expect(details).toContainText('Essais1');
  await expect(details).toContainText('✓ bien centrée');

  await page.reload();
  await expect(tile(page, 43)).toHaveAttribute('data-level', 'learning');
});

test('an abandoned exercise counts as difficult', async ({ page }) => {
  await page.locator('#start').click();
  await expect(page.locator('#hint')).toContainText('C’est juste', { timeout: 10_000 });
  await page.waitForTimeout(800); // sing long enough for the attempt to count
  await page.locator('#start').click();

  await expect(tile(page, 43)).toHaveAttribute('data-level', 'difficult');
  await expect(page.locator('#note-details')).toContainText('1 (dont 1 abandonné)');
});

test('stopping during the reference note records nothing', async ({ page }) => {
  await page.locator('#start').click();
  await page.locator('#start').click();
  await expect(tile(page, 43)).toHaveAttribute('data-level', 'new');
});

test('selecting a tile shows its details and can make it the target', async ({ page }) => {
  const practise = page.locator('#practise-note');
  await expect(practise).toBeHidden();

  await tile(page, 50).click();
  await expect(tile(page, 50)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#note-details')).toContainText('Ré3');
  await expect(practise).toBeVisible();

  await practise.click();
  await expect(page.locator('#note-detail')).toContainText('D3');
  await expect(tile(page, 50)).toHaveClass(/is-target/);
  await expect(practise).toBeHidden();
});
