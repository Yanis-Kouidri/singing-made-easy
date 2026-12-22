import { expect, test, type Page } from '@playwright/test';

// What the app plays and when it listens. The page is instrumented to count
// the oscillators sounding now and the microphones opened.

/** Simulated permission prompt: long enough to click elsewhere meanwhile. */
const PROMPT_MS = 500;

interface AudioProbe {
  micRequests: number;
  liveMics(): number;
  /** Seconds left to each sound being played now. */
  sounding(): number[];
}

declare global {
  interface Window {
    probe: AudioProbe;
  }
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript((promptMs) => {
    const tracks: MediaStreamTrack[] = [];
    const sounds: { osc: OscillatorNode; start: number; end: number }[] = [];
    window.probe = {
      micRequests: 0,
      liveMics: () => tracks.filter((t) => t.readyState === 'live').length,
      sounding: () =>
        sounds
          .map(({ osc, start, end }) => ({ start, end, now: osc.context.currentTime }))
          .filter(({ start, end, now }) => start <= now && now < end)
          .map(({ end, now }) => end - now),
    };

    const media = navigator.mediaDevices;
    const getUserMedia = media.getUserMedia.bind(media);
    media.getUserMedia = async (constraints) => {
      window.probe.micRequests++;
      await new Promise((resolve) => setTimeout(resolve, promptMs));
      const stream = await getUserMedia(constraints);
      tracks.push(...stream.getTracks());
      return stream;
    };

    const { start, stop } = OscillatorNode.prototype;
    OscillatorNode.prototype.start = function (when = 0) {
      sounds.push({ osc: this, start: Math.max(when, this.context.currentTime), end: Infinity });
      start.call(this, when);
    };
    OscillatorNode.prototype.stop = function (when = 0) {
      const sound = sounds.find((s) => s.osc === this);
      if (sound) sound.end = Math.max(when, this.context.currentTime);
      stop.call(this, when);
    };
  }, PROMPT_MS);
  await page.goto('./');
});

const soundCount = (page: Page) => page.evaluate(() => window.probe.sounding().length);
const liveMics = (page: Page) => page.evaluate(() => window.probe.liveMics());
const micRequests = (page: Page) => page.evaluate(() => window.probe.micRequests);

test('stopping cuts the reference note, and a new run waits for its own', async ({ page }) => {
  const start = page.locator('#start');
  await start.click();
  await expect.poll(() => soundCount(page)).toBe(1);
  await page.waitForTimeout(700);
  await start.click();
  expect(await soundCount(page)).toBe(0);

  await start.click();
  await expect.poll(() => soundCount(page)).toBe(1);
  // Nothing is scored while the reference plays: the microphone may pick it up.
  const left = await page.waitForFunction(() => {
    if (document.getElementById('progress-text')!.textContent!.startsWith('0,0')) return null;
    return { sounds: window.probe.sounding().length };
  });
  expect(await left.jsonValue()).toEqual({ sounds: 0 });
});

test('starting a vocalise replaces the pattern being listened to', async ({ page }) => {
  await page.locator('#tab-vocalise').click();
  await page.locator('#listen').click();
  await expect.poll(() => soundCount(page)).toBe(1);

  await page.locator('#start').click();
  await expect(page.locator('#hint')).toHaveText('🔊 Écoute bien le motif…');
  await page.waitForTimeout(400);
  expect(await soundCount(page)).toBe(1);
});

test('switching tabs silences the reference', async ({ page }) => {
  await page.locator('#tab-vocalise').click();
  await page.locator('#listen').click();
  await expect.poll(() => soundCount(page)).toBe(1);

  await page.locator('#tab-hold').click();
  expect(await soundCount(page)).toBe(0);
  await expect(page.locator('#listen')).toBeEnabled();
});

test('changing the key stops the song being listened to', async ({ page }) => {
  await page.locator('#tab-repertoire').click();
  await page.locator('#listen').click();
  await expect.poll(() => soundCount(page)).toBe(1);

  await page.locator('#song-up').click();
  expect(await soundCount(page)).toBe(0);
  await expect(page.locator('#listen')).toHaveText('🔊 Écouter la chanson');
});

test('clicking twice during the permission prompt opens a single microphone', async ({ page }) => {
  const start = page.locator('#start');
  await start.click();
  await start.click();
  await expect(start).toHaveText('Arrêter');
  await page.waitForTimeout(PROMPT_MS);
  expect(await micRequests(page)).toBe(1);
  expect(await liveMics(page)).toBe(1);
});

test('switching tabs during the permission prompt gives up the run', async ({ page }) => {
  await page.locator('#start').click();
  await page.locator('#tab-vocalise').click();
  await expect.poll(() => liveMics(page)).toBe(1);
  await page.waitForTimeout(300);
  await expect(page.locator('#start')).toHaveText('Commencer');
  expect(await soundCount(page)).toBe(0);
});

test('stopping releases the microphone and the next run reopens it', async ({ page }) => {
  const start = page.locator('#start');
  const hint = page.locator('#hint');
  await page.locator('#tab-free').click();
  await start.click();
  await expect(hint).toContainText('Pile sur le Sol');

  await start.click();
  expect(await liveMics(page)).toBe(0);
  await expect(page.locator('#sung-note')).toHaveText('–');

  await start.click();
  await expect(hint).toContainText('Pile sur le Sol');
  expect(await liveMics(page)).toBe(1);
});

test('the microphone stays open between runs, then closes when nothing follows', async ({ page }) => {
  await page.clock.install();
  await page.locator('#start').click();
  await expect(page.locator('#result')).toBeVisible({ timeout: 15_000 });
  expect(await liveMics(page)).toBe(1);

  await page.clock.fastForward(31_000);
  await expect.poll(() => liveMics(page)).toBe(0);
});

test('the range test listens as long on a fast screen', async ({ page }) => {
  // A 250 Hz display, more or less.
  await page.evaluate(() => {
    window.requestAnimationFrame = (callback) => window.setTimeout(() => callback(performance.now()), 4);
    window.cancelAnimationFrame = (id) => window.clearTimeout(id);
  });
  await page.locator('#range-test').click();
  await expect.poll(() => liveMics(page)).toBe(1);
  const opened = Date.now();
  await expect(page.locator('#hint')).toContainText('Test 2/2');
  // 1.5 s of voice, minus the delay to notice the open microphone; counting 90 frames took 0.4 s.
  expect(Date.now() - opened).toBeGreaterThan(900);
});
