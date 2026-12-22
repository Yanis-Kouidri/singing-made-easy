import type { TargetNote } from './graph';
import { foldOctave } from './music';
import { ATTACK_SKIP, LATE_GRACE, type NoteResult, type PatternRun } from './vocalise';

/**
 * Glide (glissando): the voice slides from one note to the next in a single
 * breath. Only the notes held at each end are judged for pitch, with loose
 * timing; in between, what matters is that the voice neither stops nor cracks.
 */

/** Length of the slide between two notes, relative to the length of a held note. */
export const SLIDE_LENGTH = 1.5;
/** In-tune time needed for a held note to count as reached (fraction of its length). */
export const HOLD_SHARE = 0.4;
/** A silence longer than this, in seconds, breaks the glide. */
export const MAX_GAP = 0.15;
/** A pitch change of this many semitones from one reading to the next is a crack, not a slide. */
export const CRACK_SEMITONES = 3;
/** Shorter jumps, in seconds, are blamed on pitch detection. */
export const CRACK_SECONDS = 0.08;
/** A voice back this close (semitones) to where it was did not crack. */
const BLIP_SEMITONES = 1.5;

/** A place where the voice did not slide smoothly. */
export interface GlideBreak {
  /** The voice stopped ("gap") or jumped to another pitch ("crack"). */
  kind: 'gap' | 'crack';
  /** Last note sung before the break. */
  midi: number;
  /** True on the way up, false on the way down. */
  rising: boolean;
}

/** The glide's shape: each note is held, then slides to the next one. */
export function glideSegments(notes: number[], noteDuration: number, start = 0): TargetNote[] {
  const segments: TargetNote[] = [];
  let t = start;
  const add = (midi: number, toMidi: number, length: number) => {
    segments.push({ start: t, end: t + length, midi, toMidi });
    t += length;
  };
  notes.forEach((midi, i) => {
    if (i > 0) add(notes[i - 1], midi, SLIDE_LENGTH * noteDuration);
    add(midi, midi, noteDuration);
  });
  return segments;
}

/** Scores one sung glide. */
export class GlideRun implements PatternRun {
  readonly notes: number[];
  readonly noteDuration: number;
  readonly toleranceCents: number;
  voicedTime = 0;
  /** Where the voice stopped or cracked, in singing order. */
  readonly breaks: GlideBreak[] = [];

  /** Held notes at even indexes, slides at odd ones. */
  private readonly segments: TargetNote[];
  private readonly low: number;
  private readonly high: number;
  private elapsed = 0;
  private readonly inTune: number[];
  private readonly voiced: number[];
  private readonly centsSum: number[];

  /** Last pitch known to be the voice, and when it was heard. */
  private last: { t: number; midi: number } | null = null;
  private silence = 0;
  /** A jump that has not lasted long enough yet to be a crack. */
  private jump: { midi: number; seconds: number } | null = null;

  constructor(notes: number[], noteDuration: number, toleranceCents: number) {
    this.notes = notes;
    this.noteDuration = noteDuration;
    this.toleranceCents = toleranceCents;
    this.segments = glideSegments(notes, noteDuration);
    this.low = Math.min(...notes);
    this.high = Math.max(...notes);
    this.inTune = notes.map(() => 0);
    this.voiced = notes.map(() => 0);
    this.centsSum = notes.map(() => 0);
  }

  /**
   * @param elapsed seconds since the first note was due
   * @param dt seconds since the previous reading
   * @param midi sung pitch as a (fractional) MIDI number, or null for silence
   */
  update(elapsed: number, dt: number, midi: number | null): void {
    this.elapsed = elapsed;
    if (this.finished) return;
    if (midi === null) {
      this.silence += dt;
      return;
    }
    this.voicedTime += dt;
    const sung = this.fold(midi);
    this.judgeNotes(elapsed, dt, sung);
    this.judgeContinuity(elapsed, dt, sung);
  }

  /**
   * Moves a pitch by whole octaves next to the glide: another octave counts,
   * as in the other exercises. Folding around the middle of the glide, not
   * around the current note, keeps "too low" from turning into "too high".
   */
  fold(midi: number): number {
    const middle = (this.low + this.high) / 2;
    return middle + foldOctave((midi - middle) * 100) / 100;
  }

  /**
   * The pitch the voice is compared with right now: the held note or, during a
   * slide, the point of the slide closest to the voice, since pace is free.
   */
  targetFor(midi: number | null): number {
    const s = this.segments[this.segmentIndex];
    const to = s.toMidi ?? s.midi;
    if (midi === null) return s.midi;
    return Math.min(Math.max(s.midi, to), Math.max(Math.min(s.midi, to), this.fold(midi)));
  }

  /** True between two held notes. */
  get sliding(): boolean {
    return this.segmentIndex % 2 === 1;
  }

  /** The held note or, during a slide, the note it leads to; null outside the glide. */
  get currentIndex(): number | null {
    return this.elapsed >= 0 && this.elapsed < this.end ? Math.ceil(this.segmentIndex / 2) : null;
  }

  get progress(): number {
    return Math.min(1, Math.max(0, this.elapsed / this.end));
  }

  get finished(): boolean {
    return this.elapsed >= this.end + LATE_GRACE * this.noteDuration;
  }

  get results(): NoteResult[] {
    const needed = HOLD_SHARE * this.noteDuration;
    return this.notes.map((midi, i) => ({
      midi,
      accuracy: Math.min(1, this.inTune[i] / needed),
      meanCents: this.voiced[i] > 0 ? this.centsSum[i] / this.voiced[i] : null,
      reached: this.inTune[i] >= needed,
    }));
  }

  get success(): boolean {
    return this.breaks.length === 0 && this.results.every((r) => r.reached);
  }

  private get end(): number {
    return this.segments.at(-1)!.end;
  }

  private get segmentIndex(): number {
    const i = this.segments.findIndex((s) => this.elapsed < s.end);
    return i < 0 ? this.segments.length - 1 : i;
  }

  private judgeNotes(t: number, dt: number, sung: number): void {
    const halfSlide = (SLIDE_LENGTH * this.noteDuration) / 2;
    this.notes.forEach((midi, i) => {
      const hold = this.segments[i * 2];
      // Sliding faster or slower than the model is fine: the note may be
      // held at any time from halfway through one slide to halfway through the next.
      if (t < hold.start - halfSlide || t >= hold.end + halfSlide) return;
      const cents = (sung - midi) * 100;
      if (Math.abs(cents) <= this.toleranceCents) this.inTune[i] += dt;
      // Which way the singer is off is only meaningful while the note is due.
      if (t < hold.start + ATTACK_SKIP * this.noteDuration || t >= hold.end) return;
      this.voiced[i] += dt;
      this.centsSum[i] += cents * dt;
    });
  }

  private judgeContinuity(t: number, dt: number, sung: number): void {
    const { last, silence } = this;
    this.silence = 0;
    if (last && silence > MAX_GAP) {
      this.addBreak('gap', last);
      this.accept(t, sung);
      return;
    }
    const leap = last ? Math.abs(foldOctave((sung - last.midi) * 100)) / 100 : 0;
    // Back where it was, or never left.
    if (!last || leap < (this.jump ? BLIP_SEMITONES : CRACK_SEMITONES)) {
      this.accept(t, sung);
      return;
    }
    const settled = this.jump && Math.abs(foldOctave((sung - this.jump.midi) * 100)) / 100 < CRACK_SEMITONES;
    this.jump = { midi: sung, seconds: settled ? this.jump!.seconds + dt : 0 };
    if (this.jump.seconds < CRACK_SECONDS) return;
    this.addBreak('crack', last);
    this.accept(t, sung);
  }

  private accept(t: number, midi: number): void {
    this.last = { t, midi };
    this.jump = null;
  }

  private addBreak(kind: GlideBreak['kind'], { t, midi }: { t: number; midi: number }): void {
    // The voice may wobble while it settles on the first note or lets go of the last one.
    const lastHold = this.segments.at(-1)!;
    if (t < ATTACK_SKIP * this.noteDuration || t >= lastHold.start + this.noteDuration / 2) return;
    const slide = this.segments.find((s, i) => i % 2 === 1 && t < s.end + this.noteDuration / 2);
    this.breaks.push({
      kind,
      midi: Math.round(Math.min(this.high, Math.max(this.low, midi))),
      rising: !!slide && slide.toMidi! > slide.midi,
    });
  }
}
