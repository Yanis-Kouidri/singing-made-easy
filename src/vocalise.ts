import { foldOctave } from './music';
import type { Range } from './voices';

/**
 * Vocalise exercise: the app plays a short pattern of notes, then the
 * singer echoes it in time. Each note is judged on its own.
 */

export interface Pattern {
  id: string;
  /** Label shown in the UI. */
  label: string;
  /** Semitones above the root, in singing order. */
  intervals: number[];
  /** The voice slides from note to note instead of singing them apart (see glide.ts). */
  glide?: boolean;
}

export const PATTERNS: Pattern[] = [
  { id: 'neighbour', label: 'Note voisine, aller-retour (3 notes)', intervals: [0, 2, 0] },
  { id: 'three', label: 'Trois notes conjointes (5 notes)', intervals: [0, 2, 4, 2, 0] },
  { id: 'five', label: 'Gamme de cinq notes (9 notes)', intervals: [0, 2, 4, 5, 7, 5, 4, 2, 0] },
  { id: 'arpeggio', label: 'Arpège majeur (5 notes)', intervals: [0, 4, 7, 4, 0] },
  { id: 'glide-fifth', label: 'Glissando à la quinte, aller-retour', intervals: [0, 7, 0], glide: true },
];

/** Note durations offered, in seconds. */
export const TEMPOS = [
  { seconds: 1.2, label: 'Lent' },
  { seconds: 0.9, label: 'Modéré' },
  { seconds: 0.6, label: 'Rapide' },
];

export function patternById(id: string): Pattern {
  return PATTERNS.find((p) => p.id === id) ?? PATTERNS[0];
}

export function patternNotes(pattern: Pattern, root: number): number[] {
  return pattern.intervals.map((i) => root + i);
}

/** Roots that keep the whole pattern within the voice range, or null if none do. */
export function rootRange(range: Range, pattern: Pattern): Range | null {
  const high = range.high - Math.max(...pattern.intervals);
  return high >= range.low ? { low: range.low, high } : null;
}

/** Start of each note ignored while the voice moves to it (fraction of a note). */
export const ATTACK_SKIP = 0.3;
/** Grace period after each note for late singers (fraction of a note). */
export const LATE_GRACE = 0.15;
/** Share of in-tune time needed for a note to count as reached. */
export const REACHED_ACCURACY = 0.5;

export interface NoteResult {
  midi: number;
  /** Share of sung time in tune within the note's window (0–1). */
  accuracy: number;
  /** Mean signed deviation in cents, or null if nothing was sung. */
  meanCents: number | null;
  reached: boolean;
}

/** One sung pass of a pattern being scored, whether its notes are sung apart or in a glide. */
export interface PatternRun {
  readonly notes: number[];
  readonly noteDuration: number;
  readonly toleranceCents: number;
  /** Seconds during which a note was being sung. */
  readonly voicedTime: number;
  update(elapsed: number, dt: number, midi: number | null): void;
  /** Index of the note the singer should be singing now, or null outside the pattern. */
  readonly currentIndex: number | null;
  readonly progress: number;
  readonly finished: boolean;
  readonly results: NoteResult[];
  readonly success: boolean;
}

/** Scores one sung pass of a pattern, note by note. */
export class VocaliseRun implements PatternRun {
  readonly notes: number[];
  readonly noteDuration: number;
  readonly toleranceCents: number;
  /** Seconds during which a note was being sung. */
  voicedTime = 0;

  private elapsed = 0;
  private readonly voiced: number[];
  private readonly inTune: number[];
  private readonly centsSum: number[];

  constructor(notes: number[], noteDuration: number, toleranceCents: number) {
    this.notes = notes;
    this.noteDuration = noteDuration;
    this.toleranceCents = toleranceCents;
    this.voiced = notes.map(() => 0);
    this.inTune = notes.map(() => 0);
    this.centsSum = notes.map(() => 0);
  }

  /**
   * @param elapsed seconds since the first note was due
   * @param dt seconds since the previous reading
   * @param midi sung pitch as a (fractional) MIDI number, or null for silence
   */
  update(elapsed: number, dt: number, midi: number | null): void {
    this.elapsed = elapsed;
    if (midi === null || this.finished) return;
    this.voicedTime += dt;

    const i = this.windowIndex(elapsed);
    if (i === null) return;
    // Another octave counts, as in the hold exercise.
    const cents = foldOctave((midi - this.notes[i]) * 100);
    const inTune = Math.abs(cents) <= this.toleranceCents;
    // The grace period only helps late singers: a singer already on the
    // next note must not be penalised for the previous one.
    if (elapsed >= (i + 1) * this.noteDuration && !inTune) return;
    this.voiced[i] += dt;
    this.centsSum[i] += cents * dt;
    if (inTune) this.inTune[i] += dt;
  }

  /** Index of the note being judged at `elapsed`, if any. */
  private windowIndex(elapsed: number): number | null {
    const d = this.noteDuration;
    const k = Math.floor(elapsed / d);
    // The previous note may still be in its grace period.
    for (const j of [k - 1, k]) {
      if (j < 0 || j >= this.notes.length) continue;
      if (elapsed >= (j + ATTACK_SKIP) * d && elapsed < (j + 1 + LATE_GRACE) * d) return j;
    }
    return null;
  }

  /** Index of the note the singer should be singing now, or null outside the pattern. */
  get currentIndex(): number | null {
    const i = Math.floor(this.elapsed / this.noteDuration);
    return this.elapsed >= 0 && i < this.notes.length ? i : null;
  }

  get progress(): number {
    return Math.min(1, Math.max(0, this.elapsed / (this.notes.length * this.noteDuration)));
  }

  get finished(): boolean {
    return this.elapsed >= (this.notes.length + LATE_GRACE) * this.noteDuration;
  }

  get results(): NoteResult[] {
    return this.notes.map((midi, i) => {
      const accuracy = this.voiced[i] > 0 ? this.inTune[i] / this.voiced[i] : 0;
      return {
        midi,
        accuracy,
        meanCents: this.voiced[i] > 0 ? this.centsSum[i] / this.voiced[i] : null,
        reached: accuracy >= REACHED_ACCURACY,
      };
    });
  }

  get success(): boolean {
    return this.results.every((r) => r.reached);
  }
}
