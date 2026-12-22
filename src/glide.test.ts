import { describe, expect, it } from 'vitest';
import { GlideRun, glideSegments } from './glide';

const D = 1; // seconds per held note
const STEP = 1 / 60; // simulated frame length
const NOTES = [48, 55, 48];
// Held notes 0–1, 2.5–3.5 and 5–6; slides in between.

/** The model's pitch at `t`, optionally sung at another pace. */
function model(t: number): number {
  const s = glideSegments(NOTES, D).find((seg) => t < seg.end);
  if (!s) return NOTES[2];
  return s.midi + ((s.toMidi! - s.midi) * (t - s.start)) / (s.end - s.start);
}

function sing(pitchAt: (t: number) => number | null, tolerance = 50): GlideRun {
  const run = new GlideRun(NOTES, D, tolerance);
  for (let t = 0; t < 10 && !run.finished; t += STEP) run.update(t, STEP, pitchAt(t));
  return run;
}

const reached = (run: GlideRun) => run.results.map((r) => r.reached);

describe('glideSegments', () => {
  it('holds each note and slides to the next, without a gap', () => {
    const segments = glideSegments(NOTES, D, 10);
    expect(segments.map((s) => [s.midi, s.toMidi])).toEqual([
      [48, 48],
      [48, 55],
      [55, 55],
      [55, 48],
      [48, 48],
    ]);
    expect(segments[0].start).toBe(10);
    expect(segments.at(-1)!.end).toBe(16);
    for (let i = 1; i < segments.length; i++) expect(segments[i].start).toBe(segments[i - 1].end);
  });
});

describe('GlideRun', () => {
  it('succeeds when the glide is sung like the model', () => {
    const run = sing(model);
    expect(run.finished).toBe(true);
    expect(run.breaks).toEqual([]);
    expect(run.success).toBe(true);
    for (const r of run.results) expect(r.meanCents).toBeCloseTo(0);
  });

  it.each([
    ['late', -0.4],
    ['early', 0.4],
  ])('accepts a singer who is a little %s', (_case, shift) => {
    expect(sing((t) => model(Math.max(0, t + shift))).success).toBe(true);
  });

  it('accepts a slide twice as fast as the model', () => {
    const fast = (t: number) => {
      if (t < 1) return 48;
      if (t < 1.75) return 48 + (7 * (t - 1)) / 0.75;
      if (t < 3.5) return 55;
      if (t < 4.25) return 55 - (7 * (t - 3.5)) / 0.75;
      return 48;
    };
    expect(sing(fast).success).toBe(true);
  });

  it('counts another octave as in tune', () => {
    expect(sing((t) => model(t) - 12).success).toBe(true);
  });

  it('flags a top note that is too low, and which way', () => {
    const run = sing((t) => Math.min(model(t), 54));
    expect(reached(run)).toEqual([true, false, true]);
    expect(run.results[1].meanCents).toBeCloseTo(-100);
    expect(run.breaks).toEqual([]);
  });

  it('hears a voice that never left the first note as too low, not too high', () => {
    const run = sing(() => 48);
    expect(reached(run)).toEqual([true, false, true]);
    expect(run.results[1].meanCents).toBeCloseTo(-700);
  });

  it('spots where the voice cracks on the way up', () => {
    // Skips from about 51 to 55 at once.
    const run = sing((t) => (t > 1.64 && t < 2.5 ? 55 : model(t)));
    expect(reached(run)).toEqual([true, true, true]);
    expect(run.breaks).toEqual([{ kind: 'crack', midi: 51, rising: true }]);
    expect(run.success).toBe(false);
  });

  it('spots a silence on the way down', () => {
    // Stops at about 52.2 for 0.4 s.
    const run = sing((t) => (t > 4.1 && t < 4.5 ? null : model(t)));
    expect(run.breaks).toEqual([{ kind: 'gap', midi: 52, rising: false }]);
  });

  it('forgives detection errors: brief blips, wrong octaves and tiny gaps', () => {
    expect(sing((t) => (t > 1.5 && t < 1.55 ? model(t) + 5 : model(t))).breaks).toEqual([]);
    expect(sing((t) => (t > 1.5 && t < 2 ? model(t) - 12 : model(t))).breaks).toEqual([]);
    expect(sing((t) => (t > 1.5 && t < 1.6 ? null : model(t))).breaks).toEqual([]);
  });

  it('ignores the voice settling at the start and letting go at the end', () => {
    expect(sing((t) => (t < 0.2 ? 53 : model(t))).success).toBe(true);
    expect(sing((t) => (t > 5.7 ? 42 : model(t))).success).toBe(true);
  });

  it('hears nothing in a silent run', () => {
    const run = sing(() => null);
    expect(run.voicedTime).toBe(0);
    expect(run.results.every((r) => !r.reached && r.meanCents === null)).toBe(true);
    expect(run.success).toBe(false);
  });

  it('compares a slide with its closest point, and a held note with itself', () => {
    const run = new GlideRun(NOTES, D, 50);
    run.update(1.5, STEP, null);
    expect(run.sliding).toBe(true);
    expect(run.currentIndex).toBe(1);
    expect(run.targetFor(50.3)).toBeCloseTo(50.3);
    expect(run.targetFor(38.3)).toBeCloseTo(50.3); // an octave below
    expect(run.targetFor(56)).toBe(55);
    run.update(3, STEP, null);
    expect(run.sliding).toBe(false);
    expect(run.targetFor(50.3)).toBe(55);
  });
});
