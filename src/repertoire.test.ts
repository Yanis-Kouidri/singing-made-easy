import { describe, expect, it } from 'vitest';
import { MAX_MIDI, MIN_MIDI, parseNote } from './music';
import {
  BEAT_SECONDS,
  HOLD_SECONDS,
  MAX_OFFSET,
  MELISMA,
  StepRun,
  TimedRun,
  autoShift,
  clampOffset,
  describeShift,
  songNotes,
  syllableAt,
  syllables,
  transpose,
  type StepNote,
} from './repertoire';
import { SONGS, songById } from './songs';
import { LATE_GRACE } from './vocalise';
import { VOICE_TYPES } from './voices';

const note = (midi: number, beats = 1): StepNote => ({ midi, beats, lyric: 'la', line: 0 });
const BASS = { low: 43, high: 60 }; // G2 → C4

describe('parseNote', () => {
  it('reads scientific pitch notation', () => {
    expect(parseNote('C4')).toBe(60);
    expect(parseNote('A4')).toBe(69);
    expect(parseNote('F#3')).toBe(54);
    expect(parseNote('Bb2')).toBe(46);
    expect(parseNote('G♯2')).toBe(44);
  });

  it('rejects malformed names', () => {
    for (const bad of ['H4', 'C', 'c4', 'C##4', '']) expect(parseNote(bad)).toBeNull();
  });
});

describe('song catalogue', () => {
  it('has unique ids and falls back to the first song', () => {
    expect(new Set(SONGS.map((s) => s.id)).size).toBe(SONGS.length);
    expect(songById('unknown')).toBe(SONGS[0]);
  });

  for (const song of SONGS) {
    it(`"${song.title}" is well formed`, () => {
      const notes = songNotes(song);
      expect(notes.length).toBeGreaterThan(0);
      expect(song.source).not.toBe('');
      for (const n of notes) {
        expect(n.beats).toBeGreaterThan(0);
        expect(n.lyric.trim()).not.toBe('');
      }
      expect(notes[0].lyric).not.toBe(MELISMA);
    });

    it(`"${song.title}" can be sung by every voice type`, () => {
      for (const voice of VOICE_TYPES) {
        const t = transpose(songNotes(song), voice, 0);
        expect(t.low).toBeGreaterThanOrEqual(MIN_MIDI);
        expect(t.high).toBeLessThanOrEqual(MAX_MIDI);
      }
    });
  }

  it('transcribes "Au clair de la lune" in C major', () => {
    const notes = songNotes(songById('au-clair-de-la-lune'));
    expect(notes).toHaveLength(44);
    expect(notes.slice(0, 11).map((n) => n.midi)).toEqual([60, 60, 60, 62, 64, 62, 60, 64, 62, 62, 60]);
    expect(notes.reduce((sum, n) => sum + n.beats, 0)).toBe(64); // 16 bars of 4/4
  });
});

describe('syllables', () => {
  const lyric = (text: string): StepNote => ({ midi: 48, beats: 1, lyric: text, line: 0 });
  const notes = [lyric('dans'), lyric(MELISMA), lyric('l’A-'), lyric('mour.')];

  it('holds a syllable over its melisma notes', () => {
    expect(syllables(notes)).toEqual([
      { text: 'dans', first: 0, last: 1 },
      { text: 'l’A-', first: 2, last: 2 },
      { text: 'mour.', first: 3, last: 3 },
    ]);
    expect(syllableAt(notes, 1)?.text).toBe('dans');
    expect(syllableAt(notes, 4)).toBeNull();
  });
});

describe('transposition', () => {
  const song = [note(55), note(64)]; // G3 → E4

  it('keeps the original key when an octave shift fits the range', () => {
    expect(autoShift(song, BASS)).toBe(-12);
    expect(autoShift(song, { low: 55, high: 72 })).toBe(0);
  });

  it('centres the song when no octave shift fits', () => {
    // Range D3–A3 (50–57); song G3–E4 centred: 53.5 − 59.5 = −6.
    expect(autoShift(song, { low: 50, high: 57 })).toBe(-6);
  });

  it('applies the singer offset and tells whether the song fits', () => {
    const t = transpose(song, BASS, 3);
    expect(t.shift).toBe(-9);
    expect([t.low, t.high]).toEqual([46, 55]);
    expect(t.fits).toBe(true);
    expect(transpose(song, BASS, 9).fits).toBe(false);
  });

  it('limits the offset', () => {
    expect(clampOffset(song, BASS, 40)).toBe(MAX_OFFSET);
    // Auto shift −12 puts G2 (43) lowest; MIN_MIDI (C2, 36) is 7 semitones below.
    expect(clampOffset(song, BASS, -40)).toBe(MIN_MIDI - 43);
  });

  it('describes the shift in words', () => {
    expect(describeShift(0)).toBe('Tonalité d’origine');
    expect(describeShift(-12)).toBe('1 octave plus grave');
    expect(describeShift(24)).toBe('2 octaves plus aiguë');
    expect(describeShift(-1)).toBe('−1 demi-ton');
    expect(describeShift(5)).toBe('+5 demi-tons');
  });
});

describe('StepRun', () => {
  const dt = 0.05;

  it('waits on a note until it is held in tune long enough', () => {
    const run = new StepRun([note(48), note(50)], 50, 0);
    let t = 0;
    // Out of tune or silent: no progress, however long.
    for (let i = 0; i < 100; i++) run.update((t += dt), dt, i % 2 ? null : 120);
    expect(run.index).toBe(0);

    let advanced = false;
    for (let held = 0; held < HOLD_SECONDS - 1e-9; held += dt) advanced = run.update((t += dt), dt, 10);
    expect(advanced).toBe(true);
    expect(run.index).toBe(1);
    expect(run.current?.midi).toBe(50);
    expect(run.starts).toEqual([0, t]);
  });

  it('starts each note from zero and finishes after the last one', () => {
    const run = new StepRun([note(48), note(48)], 50, 0);
    let t = 0;
    while (!run.finished) run.update((t += dt), dt, 0);
    expect(run.starts).toHaveLength(3);
    expect(run.starts[2] - run.starts[1]).toBeGreaterThanOrEqual(HOLD_SECONDS - 1e-9);
    expect(run.current).toBeNull();
    expect(run.update(t + dt, dt, 0)).toBe(false);
  });

  it('lays the notes out as a piano roll around the current note', () => {
    const run = new StepRun([note(48), note(50, 2), note(52)], 50, 10);
    // Current note: from its start, at least its own length.
    const close = (n: number) => expect.closeTo(n, 9);
    expect(run.targets(10)).toEqual([
      { start: 10, end: close(10 + BEAT_SECONDS), midi: 48 },
      { start: close(10 + BEAT_SECONDS), end: close(10 + 3 * BEAT_SECONDS), midi: 50 },
      { start: close(10 + 3 * BEAT_SECONDS), end: close(10 + 4 * BEAT_SECONDS), midi: 52 },
    ]);
    // While the singer takes their time, the current note stretches past "now".
    const late = run.targets(20);
    expect(late[0].end).toBeGreaterThan(20);
    expect(late[1].start).toBe(late[0].end);

    // Notes already sung stay where they were sung.
    run.update(21, HOLD_SECONDS, 0);
    const after = run.targets(21);
    expect(after[0]).toEqual({ start: 10, end: 21, midi: 48 });
    expect(after[1].start).toBe(21);
  });
});

describe('TimedRun', () => {
  const dt = 0.02;
  const beat = 0.5;
  /** Sings `pitch(t)` (MIDI, or null) from `from` to `to`, frame by frame. */
  const sing = (run: TimedRun, from: number, to: number, pitch: (t: number) => number | null) => {
    for (let t = from; t < to; t += dt) run.update(t, dt, pitch(t));
  };

  it('times each note from its length in beats', () => {
    const run = new TimedRun([note(48), note(50, 2), note(52)], beat, 50, 10);
    expect(run.starts).toEqual([10, 10.5, 11.5, 12]);
    expect(run.targets()).toEqual([
      { start: 10, end: 10.5, midi: 48 },
      { start: 10.5, end: 11.5, midi: 50 },
      { start: 11.5, end: 12, midi: 52 },
    ]);
  });

  it('follows the note due now and finishes after a short grace period', () => {
    const run = new TimedRun([note(48), note(50, 2)], beat, 50, 0);
    run.update(-1, dt, null);
    expect(run.index).toBe(0);
    run.update(0.7, dt, null);
    expect(run.current?.midi).toBe(50);
    expect(run.progress).toBeCloseTo(0.7 / 1.5);
    run.update(1.5, dt, null);
    expect(run.index).toBe(2);
    expect(run.finished).toBe(false);
    run.update(1.5 + LATE_GRACE * beat, dt, null);
    expect(run.finished).toBe(true);
  });

  it('judges each note on its own, ignoring octaves', () => {
    const run = new TimedRun([note(48), note(50, 2), note(52)], beat, 50, 0);
    // Right on the first note, an octave below on the second, a semitone flat on the third.
    sing(run, 0, 2.2, (t) => (t < 0.5 ? 48 : t < 1.5 ? 38 : 51));
    expect(run.finished).toBe(true);
    expect(run.results.map((r) => r.reached)).toEqual([true, true, false]);
    expect(run.results[2].meanCents).toBeCloseTo(-100);
  });

  it('counts a silent note as missed', () => {
    const run = new TimedRun([note(48), note(50)], beat, 50, 0);
    sing(run, 0, 1.3, (t) => (t < 0.5 ? 48 : null));
    expect(run.results.map((r) => r.reached)).toEqual([true, false]);
    expect(run.results[1].meanCents).toBeNull();
  });

  it('lets a late singer finish the previous note', () => {
    const run = new TimedRun([note(48), note(50)], beat, 50, 0);
    // Silent at first, then the first note sung late, past its window.
    sing(run, 0, 0.6, (t) => (t < 0.3 ? null : 48));
    expect(run.results[0].reached).toBe(true);
    expect(run.results[1].meanCents).toBeNull();
  });
});
