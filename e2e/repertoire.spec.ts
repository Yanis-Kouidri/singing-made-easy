import { expect, test } from '@playwright/test';

// The fake microphone sings a steady G2 (see playwright.config.ts).

test.beforeEach(async ({ page }) => {
  await page.goto('./');
  await page.locator('#tab-repertoire').click();
});

test('shows the song picked in the repertoire, in the voice range', async ({ page }) => {
  await expect(page.locator('#tab-repertoire')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#song-settings')).toBeVisible();
  for (const id of ['#hold-settings', '#vocalise-settings', '#goal-field', '#progress-card']) {
    await expect(page.locator(id)).toBeHidden();
  }
  await expect(page.locator('#song')).toHaveValue('au-clair-de-la-lune');
  await expect(page.locator('#listen')).toHaveText('🔊 Écouter la chanson');

  // Bass range G2–C4: the song (G3–E4) moves down an octave, keeping its key.
  await expect(page.locator('#song-key')).toHaveText('1 octave plus grave');
  await expect(page.locator('#song-notes')).toHaveText('De Sol2 à Mi3');
  await expect(page.locator('#song-warning')).toBeHidden();
  await expect(page.locator('#song-lyrics')).toHaveText('Au clair de la lu-ne, mon a-mi Pier-rot,');

  // Moving it too high warns the singer; the setting survives a reload.
  for (let i = 0; i < 9; i++) await page.locator('#song-up').click();
  await expect(page.locator('#song-key')).toHaveText('−3 demi-tons');
  await expect(page.locator('#song-warning')).toBeVisible();
  await page.reload();
  await expect(page.locator('#song-key')).toHaveText('−3 demi-tons');
});

test('waits on each note until it is sung in tune', async ({ page }) => {
  // Seven semitones up, the song starts on G3: the sung G2 matches it an octave below.
  for (let i = 0; i < 7; i++) await page.locator('#song-up').click();
  await expect(page.locator('#song-notes')).toHaveText('De Ré3 à Si3');

  await page.locator('#start').click();
  await expect(page.locator('#start')).toHaveText('Arrêter');
  await expect(page.locator('#tab-hold')).toBeDisabled();

  // "Au clair de" are three G notes; "la" is an A, which the G2 never reaches.
  await expect(page.locator('#song-lyrics .current')).toHaveText('la', { timeout: 10_000 });
  await expect(page.locator('#song-lyrics .sung')).toHaveText(['Au', 'clair', 'de']);
  await expect(page.locator('#progress-text')).toHaveText('Note 4 / 44');
  await expect(page.locator('#hint')).toContainText('« la » sur La3');
  await expect(page.locator('#listen')).toHaveText('🔊 Réentendre la note');

  await page.waitForTimeout(1_000);
  await expect(page.locator('#progress-text')).toHaveText('Note 4 / 44');

  await page.locator('#start').click();
  await expect(page.locator('#start')).toHaveText('Commencer');
  await expect(page.locator('#tab-hold')).toBeEnabled();
});
