import { describe, expect, it } from 'vitest';
import {
  ATTACK_SKIP,
  LATE_GRACE,
  PATTERNS,
  VocaliseRun,
  patternById,
  patternNotes,
  rootRange,
} from './vocalise';

const D = 1; // seconds per note
const STEP = 0.02; // simulated frame length

/** Sings `pitchAt(elapsed)` from 0 to `until`, frame by frame. */
function sing(run: VocaliseRun, pitchAt: (elapsed: number) => number | null, until = 10): void {
  for (let t = 0; t < until && !run.finished; t += STEP) run.update(t, STEP, pitchAt(t));
}

/** A singer who sings each note exactly on time. */
const onTime = (notes: number[]) => (t: number) => notes[Math.min(notes.length - 1, Math.floor(t / D))];

describe('patterns', () => {
  it('have unique ids and start on the root', () => {
    expect(new Set(PATTERNS.map((p) => p.id)).size).toBe(PATTERNS.length);
    for (const p of PATTERNS) expect(p.intervals[0]).toBe(0);
  });

  it('fall back to the first pattern for an unknown id', () => {
    expect(patternById('nope')).toBe(PATTERNS[0]);
  });

  it('turn intervals into notes from a root', () => {
    expect(patternNotes(patternById('arpeggio'), 48)).toEqual([48, 52, 55, 52, 48]);
  });
});

describe('rootRange', () => {
  const bass = { low: 43, high: 60 };

  it('keeps the highest note of the pattern within the range', () => {
    expect(rootRange(bass, patternById('neighbour'))).toEqual({ low: 43, high: 58 });
    expect(rootRange(bass, patternById('five'))).toEqual({ low: 43, high: 53 });
  });

  it('is null when the pattern does not fit', () => {
    expect(rootRange({ low: 50, high: 55 }, patternById('arpeggio'))).toBeNull();
  });
});

describe('VocaliseRun', () => {
  const notes = [48, 50, 52];

  it('reaches every note when sung on time', () => {
    const run = new VocaliseRun(notes, D, 50);
    sing(run, onTime(notes));
    expect(run.finished).toBe(true);
    expect(run.success).toBe(true);
    for (const r of run.results) {
      expect(r.accuracy).toBeCloseTo(1);
      expect(r.meanCents).toBeCloseTo(0);
    }
  });

  it('flags the note sung out of tune and its direction', () => {
    const run = new VocaliseRun(notes, D, 50);
    sing(run, (t) => (Math.floor(t / D) === 1 ? 49 : onTime(notes)(t))); // 2nd note a semitone flat
    expect(run.success).toBe(false);
    expect(run.results.map((r) => r.reached)).toEqual([true, false, true]);
    expect(run.results[1].meanCents).toBeCloseTo(-100);
  });

  it('does not penalise the glide at the start of each note', () => {
    const run = new VocaliseRun(notes, D, 50);
    // Still on the previous pitch for the first quarter of each note.
    sing(run, (t) => {
      const i = Math.floor(t / D);
      return t - i * D < 0.25 * D && i > 0 ? notes[i - 1] : notes[Math.min(i, notes.length - 1)];
    });
    expect(run.success).toBe(true);
    expect(ATTACK_SKIP).toBeGreaterThan(0.25);
  });

  it('accepts a slightly late last note', () => {
    const run = new VocaliseRun([48], D, 50);
    sing(run, (t) => (t < 0.9 * D ? null : 48));
    expect(run.results[0].reached).toBe(true);
    expect(LATE_GRACE).toBeGreaterThan(0);
  });

  it('ignores a next note sung on time during the grace period', () => {
    const run = new VocaliseRun(notes, D, 50);
    sing(run, onTime(notes));
    // Without this rule, each note would lose its grace period to the next one.
    expect(run.results[0].accuracy).toBeCloseTo(1);
    expect(run.results[1].accuracy).toBeCloseTo(1);
  });

  it('marks unsung notes as not reached', () => {
    const run = new VocaliseRun(notes, D, 50);
    sing(run, (t) => (t >= 2 * D ? null : onTime(notes)(t)));
    expect(run.results[2]).toEqual({ midi: 52, accuracy: 0, meanCents: null, reached: false });
  });

  it('counts another octave as in tune', () => {
    const run = new VocaliseRun(notes, D, 50);
    sing(run, (t) => onTime(notes)(t) - 12);
    expect(run.success).toBe(true);
  });

  it('tracks the current note and progress', () => {
    const run = new VocaliseRun(notes, D, 50);
    run.update(1.5, STEP, null);
    expect(run.currentIndex).toBe(1);
    expect(run.progress).toBeCloseTo(0.5);
    run.update(3.05, STEP, null);
    expect(run.currentIndex).toBeNull();
    expect(run.finished).toBe(false);
    run.update(3 + LATE_GRACE * D, STEP, null);
    expect(run.finished).toBe(true);
  });

  it('only counts voiced time', () => {
    const run = new VocaliseRun(notes, D, 50);
    sing(run, (t) => (t < 1 ? 48 : null));
    expect(run.voicedTime).toBeCloseTo(1, 1);
  });
});
