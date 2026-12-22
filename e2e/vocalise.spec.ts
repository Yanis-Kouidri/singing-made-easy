import { expect, test, type Page } from '@playwright/test';
import { singGlide } from './singGlide';

// The fake microphone sings a steady G2 (MIDI 43), the bass range's lowest note.

const tile = (page: Page, midi: number) => page.locator(`.note-tile[data-midi="${midi}"]`);

test.beforeEach(async ({ page }) => {
  await page.goto('./');
  await page.locator('#tab-vocalise').click();
});

test('shows the vocalise settings and keeps the tab after a reload', async ({ page }) => {
  await expect(page.locator('#tab-vocalise')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#vocalise-settings')).toBeVisible();
  await expect(page.locator('#hold-settings')).toBeHidden();
  await expect(page.locator('#other-note')).toBeHidden();
  await expect(page.locator('#pattern-notes')).toHaveText('Sol2 – La2 – Sol2');

  await page.reload();
  await expect(page.locator('#vocalise-settings')).toBeVisible();
});

test('keeps the whole pattern within the voice range', async ({ page }) => {
  await page.locator('#pattern').selectOption('five');
  await expect(page.locator('#pattern-notes')).toHaveText('Sol2 – La2 – Si2 – Do3 – Ré3 – Do3 – Si2 – La2 – Sol2');

  // Bass range G2–C4: the five-note scale can start at most on F3 (C4 − 7 semitones).
  const up = page.locator('#root-up');
  for (let i = 0; i < 10; i++) await up.click();
  await expect(page.locator('#root-name')).toHaveText('Fa3');
  await expect(up).toBeDisabled();
  await expect(page.locator('.note-tile')).toHaveCount(11);
});

test('scores each note of the pattern and records the attempt', async ({ page }) => {
  await page.locator('#tempo').selectOption('0.6');
  await page.locator('#start').click();

  const hint = page.locator('#hint');
  await expect(hint).toContainText('Écoute bien le motif');
  await expect(hint).toContainText('À toi dans', { timeout: 5_000 });
  await expect(page.locator('#vocalise-result')).toBeVisible({ timeout: 15_000 });

  // Singing G2 throughout: the 1st and 3rd notes are right, the 2nd (A2) is flat.
  await expect(page.locator('.note-chip')).toHaveText(['Sol2 ✓', 'La2 ↓ trop bas', 'Sol2 ✓']);
  await expect(hint).toContainText('2 notes justes sur 3');

  await expect(tile(page, 43)).toHaveAttribute('data-level', 'learning');
  const details = page.locator('#note-details');
  await expect(details).toContainText('Départ Sol2 · En cours');
  await expect(details).toContainText('La2 (2e note), ↓ plutôt trop bas');

  // Tracked separately from the hold-a-note progress.
  await page.locator('#tab-hold').click();
  await expect(tile(page, 43)).toHaveAttribute('data-level', 'new');
});

test('changing the voice moves the pattern to its lowest start', async ({ page }) => {
  await page.locator('#root-up').click();
  await page.locator('#root-up').click();
  await expect(page.locator('#root-name')).toHaveText('La2');
  await page.locator('#voice').selectOption('baritone');
  await expect(page.locator('#root-name')).toHaveText('Si2');
});

test("switching tabs hides the other exercise's result", async ({ page }) => {
  await page.locator('#tab-hold').click();
  await page.locator('#start').click();
  await expect(page.locator('#result')).toBeVisible({ timeout: 15_000 });

  await page.locator('#tab-vocalise').click();
  await expect(page.locator('#result')).toBeHidden();
  await expect(page.locator('#vocalise-result')).toBeHidden();
  await page.locator('#tab-hold').click();
  await expect(page.locator('#result')).toBeHidden();
});

test('stopping while the pattern plays records nothing', async ({ page }) => {
  await page.locator('#start').click();
  await expect(page.locator('#start')).toHaveText('Arrêter');
  await page.locator('#start').click();
  await expect(page.locator('#start')).toHaveText('Commencer');
  await expect(tile(page, 43)).toHaveAttribute('data-level', 'new');
});

test('"Motif suivant" starts a semitone higher', async ({ page }) => {
  await page.locator('#tempo').selectOption('0.6');
  await page.locator('#start').click();
  await expect(page.locator('#vocalise-result')).toBeVisible({ timeout: 15_000 });

  const next = page.locator('#vocalise-next');
  await expect(next).toHaveText('Motif suivant (départ Sol♯2)');
  await next.click();
  await expect(page.locator('#root-name')).toHaveText('Sol♯2');
  await expect(page.locator('#start')).toHaveText('Arrêter');
});

test('a glide that stays on its first note is told the top is too low', async ({ page }) => {
  await singGlide(page);
  await expect(page.locator('.note-chip')).toHaveText([
    'Départ Sol2 ✓',
    'Sommet Ré3 ↓ trop bas',
    'Arrivée Sol2 ✓',
    'Son continu ✓',
  ]);
});
