import type { TargetNote } from './graph';
import { MAX_MIDI, MIN_MIDI, foldOctave, parseNote } from './music';
import type { Song } from './songs';
import { ATTACK_SKIP, LATE_GRACE, REACHED_ACCURACY } from './vocalise';
import type { Range } from './voices';

/** A song note ready to sing: transposed pitch, length and syllable. */
export interface StepNote {
  midi: number;
  beats: number;
  lyric: string;
  /** Index of its line of lyrics. */
  line: number;
}

/** Step by step (the run waits on each note) or in rhythm (the song goes on at its tempo). */
export type SongMode = 'step' | 'rhythm';
export const SONG_MODES: readonly SongMode[] = ['step', 'rhythm'];

/** Tempos offered in rhythm mode, in beats per minute. */
export const SONG_TEMPOS = [
  { bpm: 60, label: 'Lent' },
  { bpm: 80, label: 'Modéré' },
  { bpm: 100, label: 'Normal' },
];

/** In-tune time needed on a note before moving on to the next one. */
export const HOLD_SECONDS = 0.3;
/** Seconds drawn per beat on the piano roll. */
export const BEAT_SECONDS = 0.6;
/** Seconds per beat when the whole song is played to the singer. */
export const LISTEN_BEAT_SECONDS = 0.45;
/** The note being sung always reaches at least this far past "now" on the piano roll. */
const ROLL_LEAD_SECONDS = 0.4;
/** Furthest the singer may move the song away from the automatic key, in semitones. */
export const MAX_OFFSET = 12;

/** Lyric of a note that holds the previous syllable (a melisma). */
export const MELISMA = '_';

/** The notes sung on one syllable: its own note and the melisma notes after it. */
export interface Syllable {
  text: string;
  first: number;
  last: number;
}

/** The syllables of the song, in order; melisma notes belong to the syllable before them. */
export function syllables(notes: StepNote[]): Syllable[] {
  const result: Syllable[] = [];
  notes.forEach((note, i) => {
    const previous = result.at(-1);
    if (note.lyric === MELISMA && previous) previous.last = i;
    else result.push({ text: note.lyric, first: i, last: i });
  });
  return result;
}

/** The syllable sung on note `index`, or null past the end. */
export function syllableAt(notes: StepNote[], index: number): Syllable | null {
  return syllables(notes).find((s) => s.first <= index && index <= s.last) ?? null;
}

/** The song's notes in the key of the sheet music. Throws on a malformed note name. */
export function songNotes(song: Song): StepNote[] {
  return song.lines.flatMap((line, i) =>
    line.map(({ note, beats, lyric }) => {
      const midi = parseNote(note);
      if (midi === null) throw new Error(`${song.id}: invalid note "${note}"`);
      return { midi, beats, lyric, line: i };
    }),
  );
}

export interface Transposition {
  /** Semitones added to the sheet music. */
  shift: number;
  notes: StepNote[];
  low: number;
  high: number;
  /** Every note lies within the singer's range. */
  fits: boolean;
}

/**
 * Semitones that move the song into the voice range. The original key is
 * kept (whole octaves) when that fits; otherwise the song is centred on the range.
 */
export function autoShift(notes: StepNote[], range: Range): number {
  const { low, high } = extent(notes);
  const centred = Math.round((range.low + range.high) / 2 - (low + high) / 2);
  const octaves = [Math.floor(centred / 12) * 12, Math.ceil(centred / 12) * 12];
  const fitting = octaves.filter((s) => low + s >= range.low && high + s <= range.high);
  if (fitting.length === 0) return centred;
  return fitting.reduce((best, s) => (Math.abs(s - centred) < Math.abs(best - centred) ? s : best));
}

/** The song moved into the voice range, then by the singer's `offset` in semitones. */
export function transpose(notes: StepNote[], range: Range, offset: number): Transposition {
  const shift = autoShift(notes, range) + clampOffset(notes, range, offset);
  const moved = notes.map((n) => ({ ...n, midi: n.midi + shift }));
  const { low, high } = extent(moved);
  return { shift, notes: moved, low, high, fits: low >= range.low && high <= range.high };
}

/** Keeps the singer's offset small and every note within the supported pitches. */
export function clampOffset(notes: StepNote[], range: Range, offset: number): number {
  const { low, high } = extent(notes);
  const auto = autoShift(notes, range);
  const min = Math.max(-MAX_OFFSET, MIN_MIDI - (low + auto));
  const max = Math.min(MAX_OFFSET, MAX_MIDI - (high + auto));
  return Math.min(max, Math.max(min, Math.round(offset)));
}

/** Describes a transposition for the UI, e.g. "1 octave plus grave" or "+3 demi-tons". */
export function describeShift(shift: number): string {
  if (shift === 0) return 'Tonalité d’origine';
  if (shift % 12 === 0) {
    const octaves = Math.abs(shift / 12);
    return `${octaves} octave${octaves > 1 ? 's' : ''} plus ${shift < 0 ? 'grave' : 'aiguë'}`;
  }
  return `${shift > 0 ? '+' : '−'}${Math.abs(shift)} demi-ton${Math.abs(shift) > 1 ? 's' : ''}`;
}

function extent(notes: StepNote[]): Range {
  const midis = notes.map((n) => n.midi);
  return { low: Math.min(...midis), high: Math.max(...midis) };
}

/**
 * Step-by-step singing: the run waits on each note until the singer has
 * held it in tune for HOLD_SECONDS, then moves on to the next one.
 */
export class StepRun {
  readonly notes: StepNote[];
  private readonly tolerance: number;
  /** Index of the note to sing; equals notes.length once the song is over. */
  index = 0;
  /** When each note was reached (seconds); one more entry, the end, once finished. */
  readonly starts: number[];
  private held = 0;

  constructor(notes: StepNote[], tolerance: number, startTime: number) {
    this.notes = notes;
    this.tolerance = tolerance;
    this.starts = [startTime];
  }

  get finished(): boolean {
    return this.index >= this.notes.length;
  }

  get current(): StepNote | null {
    return this.notes[this.index] ?? null;
  }

  /** Seconds held in tune on the current note, out of HOLD_SECONDS. */
  get heldTime(): number {
    return this.held;
  }

  /** Feeds one frame; returns true when the run moved on to the next note. */
  update(t: number, dt: number, cents: number | null): boolean {
    if (this.finished || cents === null || Math.abs(cents) > this.tolerance) return false;
    this.held += dt;
    if (this.held < HOLD_SECONDS) return false;
    this.held = 0;
    this.index++;
    this.starts.push(t);
    return true;
  }

  /**
   * Piano-roll targets at time `now`: notes already sung where they were
   * sung, the current note under the "now" line until it is sung, the
   * following ones after it.
   */
  targets(now: number): TargetNote[] {
    const result: TargetNote[] = [];
    let cursor = 0;
    this.notes.forEach((note, i) => {
      const length = note.beats * BEAT_SECONDS;
      let start: number;
      let end: number;
      if (i < this.index) {
        [start, end] = [this.starts[i], this.starts[i + 1]];
      } else if (i === this.index) {
        start = this.starts[i];
        end = Math.max(start + length, now + ROLL_LEAD_SECONDS);
      } else {
        [start, end] = [cursor, cursor + length];
      }
      result.push({ start, end, midi: note.midi });
      cursor = end;
    });
    return result;
  }
}

/** How one note of a song was sung in rhythm mode. */
export interface SungNote {
  /** Share of sung time in tune within the note's window (0–1). */
  accuracy: number;
  /** Mean signed deviation in cents, or null if nothing was sung. */
  meanCents: number | null;
  reached: boolean;
}

/**
 * Rhythm mode: the song goes on at its tempo and each note is judged
 * within its own time window, as in a vocalise.
 */
export class TimedRun {
  readonly notes: StepNote[];
  readonly beatSeconds: number;
  /** When each note is due (seconds); one more entry, the end of the song. */
  readonly starts: number[];
  private readonly tolerance: number;
  private now = -Infinity;
  private readonly voiced: number[];
  private readonly inTune: number[];
  private readonly centsSum: number[];

  constructor(notes: StepNote[], beatSeconds: number, tolerance: number, startTime: number) {
    this.notes = notes;
    this.beatSeconds = beatSeconds;
    this.tolerance = tolerance;
    this.starts = [startTime];
    for (const n of notes) this.starts.push(this.starts.at(-1)! + n.beats * beatSeconds);
    this.voiced = notes.map(() => 0);
    this.inTune = notes.map(() => 0);
    this.centsSum = notes.map(() => 0);
  }

  /**
   * @param t seconds on the run's clock
   * @param dt seconds since the previous reading
   * @param midi sung pitch as a (fractional) MIDI number, or null for silence
   */
  update(t: number, dt: number, midi: number | null): void {
    this.now = t;
    if (midi === null || this.finished) return;
    const i = this.judgedIndex(t);
    if (i === null) return;
    // Another octave counts, as in the other exercises.
    const cents = foldOctave((midi - this.notes[i].midi) * 100);
    const inTune = Math.abs(cents) <= this.tolerance;
    // The grace period only helps late singers, not those already on the next note.
    if (t >= this.starts[i + 1] && !inTune) return;
    this.voiced[i] += dt;
    this.centsSum[i] += cents * dt;
    if (inTune) this.inTune[i] += dt;
  }

  /** Index of the note due now: 0 before the song starts, notes.length after it ends. */
  get index(): number {
    const k = this.lastStarted(this.now);
    return k < 0 ? 0 : k;
  }

  get current(): StepNote | null {
    return this.notes[this.index] ?? null;
  }

  get finished(): boolean {
    return this.now >= this.end + LATE_GRACE * this.beatSeconds;
  }

  /** Share of the song already gone by (0–1). */
  get progress(): number {
    const start = this.starts[0];
    return Math.min(1, Math.max(0, (this.now - start) / (this.end - start)));
  }

  targets(): TargetNote[] {
    return this.notes.map((n, i) => ({ start: this.starts[i], end: this.starts[i + 1], midi: n.midi }));
  }

  get results(): SungNote[] {
    return this.notes.map((_, i) => {
      const accuracy = this.voiced[i] > 0 ? this.inTune[i] / this.voiced[i] : 0;
      return {
        accuracy,
        meanCents: this.voiced[i] > 0 ? this.centsSum[i] / this.voiced[i] : null,
        reached: accuracy >= REACHED_ACCURACY,
      };
    });
  }

  private get end(): number {
    return this.starts[this.notes.length];
  }

  /** Index of the last note whose window has started by `t` (notes.length after the end), or -1. */
  private lastStarted(t: number): number {
    let k = -1;
    while (k + 1 <= this.notes.length && this.starts[k + 1] <= t) k++;
    return k;
  }

  /** Note judged at `t`: its window skips the attack and runs into a short grace period. */
  private judgedIndex(t: number): number | null {
    const k = this.lastStarted(t);
    for (const j of [k - 1, k]) {
      if (j < 0 || j >= this.notes.length) continue;
      const attack = ATTACK_SKIP * Math.min(this.starts[j + 1] - this.starts[j], this.beatSeconds);
      if (t >= this.starts[j] + attack && t < this.starts[j + 1] + LATE_GRACE * this.beatSeconds) return j;
    }
    return null;
  }
}
