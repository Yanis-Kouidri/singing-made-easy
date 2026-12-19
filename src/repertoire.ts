import type { TargetNote } from './graph';
import { MAX_MIDI, MIN_MIDI, parseNote } from './music';
import type { Song } from './songs';
import type { Range } from './voices';

/** A song note ready to sing: transposed pitch, length and syllable. */
export interface StepNote {
  midi: number;
  beats: number;
  lyric: string;
  /** Index of its line of lyrics. */
  line: number;
}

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
