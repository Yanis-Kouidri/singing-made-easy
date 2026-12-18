import { describe, expect, it } from 'vitest';
import { FREE_TOLERANCE, HYSTERESIS, NoteFollower, describePitch, gaugePosition } from './freeSinging';
import { midiToFreq } from './music';

const G2 = 43;

describe('NoteFollower', () => {
  it('follows nothing until a note is sung', () => {
    const f = new NoteFollower();
    expect(f.update(null)).toBeNull();
    expect(f.update(midiToFreq(G2 + 0.2))).toBe(G2);
  });

  it('keeps the note while the voice hovers around the halfway point', () => {
    const f = new NoteFollower();
    f.update(midiToFreq(G2));
    expect(f.update(midiToFreq(G2 + 0.55))).toBe(G2);
    expect(f.update(midiToFreq(G2 + 0.5 + HYSTERESIS - 0.01))).toBe(G2);
    expect(f.update(midiToFreq(G2 + 0.5 + HYSTERESIS + 0.01))).toBe(G2 + 1);
    expect(f.update(midiToFreq(G2 + 0.45))).toBe(G2 + 1);
  });

  it('jumps straight to another note', () => {
    const f = new NoteFollower();
    f.update(midiToFreq(G2));
    expect(f.update(midiToFreq(G2 + 7))).toBe(G2 + 7);
  });

  it('snaps to the nearest note after a silence', () => {
    const f = new NoteFollower();
    f.update(midiToFreq(G2));
    expect(f.update(null)).toBe(G2);
    expect(f.update(midiToFreq(G2 + 0.55))).toBe(G2 + 1);
  });
});

describe('describePitch', () => {
  it('says when the singer is right on the note', () => {
    expect(describePitch(G2, FREE_TOLERANCE)).toEqual(['✓ Pile sur le Sol', 'good']);
    expect(describePitch(G2, -FREE_TOLERANCE)[1]).toBe('good');
  });

  it('names the neighbours when the singer is between two notes', () => {
    expect(describePitch(G2, 30)).toEqual(['↑ Un peu haut : entre Sol et Sol♯', 'off']);
    expect(describePitch(G2, -30)).toEqual(['↓ Un peu bas : entre Fa♯ et Sol', 'off']);
  });
});

describe('gaugePosition', () => {
  it('maps −50…+50 cents to 0…1 and clamps beyond', () => {
    expect(gaugePosition(0)).toBe(0.5);
    expect(gaugePosition(-50)).toBe(0);
    expect(gaugePosition(25)).toBe(0.75);
    expect(gaugePosition(65)).toBe(1);
    expect(gaugePosition(-80)).toBe(0);
  });
});
