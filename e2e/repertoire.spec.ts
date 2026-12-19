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

test('rhythm mode offers a tempo and a sung melody', async ({ page }) => {
  await expect(page.locator('#song-mode')).toHaveValue('step');
  await expect(page.locator('#song-tempo-field')).toBeHidden();
  await page.locator('#song-mode').selectOption('rhythm');
  await expect(page.locator('#song-tempo')).toHaveValue('60');
  await expect(page.locator('#song-guide')).not.toBeChecked();
  await page.locator('#song-tempo').selectOption('100');

  await page.reload();
  await expect(page.locator('#song-mode')).toHaveValue('rhythm');
  await expect(page.locator('#song-tempo')).toHaveValue('100');
});

test('rhythm mode counts in, runs at its tempo and scores each syllable', async ({ page }) => {
  test.setTimeout(90_000);
  // As above, the song starts on G3: only the G notes match the sung G2.
  for (let i = 0; i < 7; i++) await page.locator('#song-up').click();
  await page.locator('#song-mode').selectOption('rhythm');
  await page.locator('#song-tempo').selectOption('100');
  await page.locator('#start').click();

  const hint = page.locator('#hint');
  await expect(hint).toHaveText('🔊 Écoute la première note…');
  await expect(hint).toContainText('À toi dans', { timeout: 5_000 });
  await expect(page.locator('#listen')).toBeDisabled();

  // The song does not wait: it moves past "la" although the A is never sung.
  await expect(page.locator('#song-lyrics .current')).toHaveText('lu-', { timeout: 10_000 });

  // 64 beats at 100 bpm: about 40 seconds.
  await expect(page.locator('#song-result')).toBeVisible({ timeout: 60_000 });
  // The C notes of the sheet (16 of 44) became the G notes sung right.
  await expect(hint).toHaveText('16 notes justes sur 44.');
  const first = page.locator('#song-score p').first().locator('span');
  await expect(first.nth(0)).toHaveClass('good');
  await expect(first.nth(3)).toHaveClass('off');
  await expect(first.nth(3)).toHaveAttribute('title', 'La3 : Trop bas');
});

test('the song being listened to can be stopped', async ({ page }) => {
  const listen = page.locator('#listen');
  await listen.click();
  await expect(listen).toHaveText('⏹ Arrêter l’écoute');
  await expect(listen).toBeEnabled();

  await listen.click();
  await expect(listen).toHaveText('🔊 Écouter la chanson');
  await expect(listen).toBeEnabled();

  // Listening again starts over, and can be stopped again.
  await listen.click();
  await expect(listen).toHaveText('⏹ Arrêter l’écoute');
  await listen.click();
  await expect(listen).toHaveText('🔊 Écouter la chanson');
});
