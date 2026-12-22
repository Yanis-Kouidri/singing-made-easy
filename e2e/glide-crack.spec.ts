import { expect, test } from '@playwright/test';
import { TONE_CRACK, fakeMicArgs } from './audio';
import { singGlide } from './singGlide';

// The fake microphone glides from G2, then jumps from A♯2 to D3.
test.use({ launchOptions: { args: fakeMicArgs(TONE_CRACK) } });

test('a voice that cracks is told where', async ({ page }) => {
  await singGlide(page);
  await expect(page.locator('.note-chip')).toHaveText([
    'Départ Sol2 ✓',
    'Sommet Ré3 ✓',
    'Arrivée Sol2 ✓',
    /^Cassure vers (La2|La♯2|Si2), en montant$/,
  ]);
  await expect(page.locator('#hint')).toContainText('la voix a cassé');
  await expect(page.locator('#note-details')).toContainText('Aucune, mais la voix a cassé en glissant');
});
