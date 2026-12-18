import { freqToMidi, noteName } from './music';

/** Free singing: deviation (cents) still counted as "right on the note". */
export const FREE_TOLERANCE = 15;

/**
 * Extra semitones past the halfway point before the followed note changes,
 * so a voice hovering between two notes does not make the display flicker.
 */
export const HYSTERESIS = 0.15;

/**
 * Follows the note closest to the voice. The note sticks until the voice
 * clearly moves to another one; after a silence it snaps to the new note.
 */
export class NoteFollower {
  /** MIDI number of the followed note, or null before anything is sung. */
  note: number | null = null;
  private silent = true;

  update(freq: number | null): number | null {
    if (freq === null) {
      this.silent = true;
      return this.note;
    }
    const midi = freqToMidi(freq);
    if (this.silent || this.note === null || Math.abs(midi - this.note) > 0.5 + HYSTERESIS) {
      this.note = Math.round(midi);
    }
    this.silent = false;
    return this.note;
  }
}

/** Hint for the singer: on the note, or which neighbour they lean towards. */
export function describePitch(note: number, cents: number, tolerance = FREE_TOLERANCE): [string, 'good' | 'off'] {
  const name = noteName(note).solfege;
  if (Math.abs(cents) <= tolerance) return [`✓ Pile sur le ${name}`, 'good'];
  return cents > 0
    ? [`↑ Un peu haut : entre ${name} et ${noteName(note + 1).solfege}`, 'off']
    : [`↓ Un peu bas : entre ${noteName(note - 1).solfege} et ${name}`, 'off'];
}

/** Needle position on the tuner gauge (0 = −50 cents, 1 = +50 cents). */
export function gaugePosition(cents: number): number {
  return Math.min(1, Math.max(0, (cents + 50) / 100));
}
