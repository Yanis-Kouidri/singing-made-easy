import { TONE_CRACK, TONE_G2, TONE_GLIDE, TONE_RANGE, writeToneWav } from './audio';

/** Generates the fake microphone recordings once, before any test runs. */
export default function globalSetup(): void {
  writeToneWav(TONE_G2, [{ freq: 98, seconds: 10 }]);
  writeToneWav(TONE_RANGE, [
    { freq: 98, seconds: 3 }, // G2
    { freq: null, seconds: 1.5 },
    { freq: 261.63, seconds: 4 }, // C4
    { freq: null, seconds: 1.5 },
  ]);

  // At 0.6 s per note, the app plays the glide (3.6 s), then counts in: singing starts after about 5.85 s.
  const [g2, d3] = [98, 146.83];
  const before = { freq: null, seconds: 5.85 };
  const after = [
    { freq: d3, seconds: 0.6 },
    { freq: d3, toFreq: g2, seconds: 0.9 },
    { freq: g2, seconds: 0.8 },
    { freq: null, seconds: 10 },
  ];
  writeToneWav(TONE_GLIDE, [before, { freq: g2, seconds: 0.6 }, { freq: g2, toFreq: d3, seconds: 0.9 }, ...after]);
  writeToneWav(TONE_CRACK, [
    before,
    { freq: g2, seconds: 0.6 },
    { freq: g2, toFreq: 116.54, seconds: 0.4 }, // A♯2
    { freq: d3, seconds: 0.5 },
    ...after,
  ]);
}
