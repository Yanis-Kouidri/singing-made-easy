import { expect, test } from '@playwright/test';
import { TONE_GLIDE, fakeMicArgs } from './audio';
import { singGlide } from './singGlide';

// The fake microphone glides smoothly from G2 to D3 and back.
test.use({ launchOptions: { args: fakeMicArgs(TONE_GLIDE) } });

test('a smooth glide succeeds and is recorded', async ({ page }) => {
  await singGlide(page);
  await expect(page.locator('.note-chip')).toHaveText(['Départ Sol2 ✓', 'Sommet Ré3 ✓', 'Arrivée Sol2 ✓', 'Son continu ✓']);
  await expect(page.locator('#hint')).toContainText('Glissando réussi');
  await expect(page.locator('#note-details')).toContainText('100 %');
});
