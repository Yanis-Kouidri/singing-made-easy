import { afterEach, describe, expect, it, vi } from 'vitest';
import { VocaliseRun } from './vocalise';
import {
  VOCALISE_PROGRESS_VERSION,
  addVocaliseAttempt,
  attemptFromRun,
  emptyVocaliseProgress,
  loadVocaliseProgress,
  parseVocaliseProgress,
  saveVocaliseProgress,
  vocaliseStats,
  type VocaliseAttempt,
  type VocaliseProgress,
} from './vocaliseProgress';

const ROOT = 43;
const PATTERN = 'neighbour';
const ok = { accuracy: 1, meanCents: 0, reached: true };
const flat = { accuracy: 0, meanCents: -120, reached: false };

function attempt(overrides: Partial<VocaliseAttempt> = {}): VocaliseAttempt {
  return {
    date: 0,
    patternId: PATTERN,
    root: ROOT,
    tolerance: 50,
    noteDuration: 1.2,
    outcome: 'success',
    notes: [ok, ok, ok],
    ...overrides,
  };
}

const failed = (notes = [ok, flat, ok]) => attempt({ outcome: 'failed', notes });

function progressWith(...attempts: VocaliseAttempt[]): VocaliseProgress {
  return attempts.reduce(addVocaliseAttempt, emptyVocaliseProgress());
}

describe('parseVocaliseProgress', () => {
  it('reads a stored history', () => {
    const stored = { version: VOCALISE_PROGRESS_VERSION, attempts: [attempt()] };
    expect(parseVocaliseProgress(JSON.stringify(stored))).toEqual(stored);
  });

  it.each([
    ['nothing stored', null],
    ['corrupt JSON', '{oops'],
    ['an unknown version', JSON.stringify({ version: 42, attempts: [attempt()] })],
  ])('starts empty with %s', (_case, json) => {
    expect(parseVocaliseProgress(json)).toEqual(emptyVocaliseProgress());
  });

  it('drops malformed attempts', () => {
    const json = JSON.stringify({
      version: VOCALISE_PROGRESS_VERSION,
      attempts: [attempt(), attempt({ notes: [{ accuracy: 'high' }] as never }), { root: 1 }],
    });
    expect(parseVocaliseProgress(json).attempts).toEqual([attempt()]);
  });
});

describe('loadVocaliseProgress / saveVocaliseProgress', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('round-trips through localStorage, separately from the hold progress', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    });
    const progress = progressWith(attempt());
    saveVocaliseProgress(progress);
    expect([...store.keys()]).toEqual(['sme-vocalise-progress']);
    expect(loadVocaliseProgress()).toEqual(progress);
  });
});

describe('attemptFromRun', () => {
  it('records each note and the outcome', () => {
    const run = new VocaliseRun([48, 50], 1, 25);
    for (let t = 0; t < 3 && !run.finished; t += 0.02) run.update(t, 0.02, 48); // 2nd note missed
    const a = attemptFromRun(run, PATTERN, 48, false, 7);
    expect(a).toMatchObject({ date: 7, patternId: PATTERN, root: 48, tolerance: 25, noteDuration: 1, outcome: 'failed' });
    expect(a.notes.map((n) => n.reached)).toEqual([true, false]);
    expect(attemptFromRun(run, PATTERN, 48, true).outcome).toBe('abandoned');
  });
});

describe('vocaliseStats', () => {
  it('is new before any attempt', () => {
    expect(vocaliseStats(emptyVocaliseProgress(), PATTERN, ROOT)).toEqual({
      root: ROOT,
      attempts: 0,
      abandons: 0,
      level: 'new',
      recentSuccessRate: null,
      weakNote: null,
      brokenGlide: false,
    });
  });

  it('tracks each pattern and starting note separately', () => {
    const progress = progressWith(attempt(), attempt({ root: 44 }), attempt({ patternId: 'five' }));
    expect(vocaliseStats(progress, PATTERN, ROOT).attempts).toBe(1);
  });

  it('needs several successes before mastery', () => {
    expect(vocaliseStats(progressWith(attempt(), attempt()), PATTERN, ROOT).level).toBe('learning');
    expect(vocaliseStats(progressWith(attempt(), attempt(), attempt()), PATTERN, ROOT).level).toBe('mastered');
  });

  it('gives partial credit for the notes reached', () => {
    // 2 of 3 notes reached: learning, not difficult.
    expect(vocaliseStats(progressWith(failed()), PATTERN, ROOT).level).toBe('learning');
    expect(vocaliseStats(progressWith(failed([flat, flat, ok])), PATTERN, ROOT).level).toBe('difficult');
    expect(vocaliseStats(progressWith(attempt({ outcome: 'abandoned' })), PATTERN, ROOT).level).toBe('difficult');
  });

  it('never masters a glide whose voice breaks, even with every note reached', () => {
    const broken = attempt({ outcome: 'failed', patternId: 'glide-fifth', tolerance: 10 });
    const stats = vocaliseStats(progressWith(broken, broken, broken), 'glide-fifth', ROOT);
    expect(stats).toMatchObject({ level: 'learning', weakNote: null, brokenGlide: true });
  });

  it('reports the recent success rate and abandons', () => {
    const stats = vocaliseStats(progressWith(attempt(), failed(), attempt({ outcome: 'abandoned' }), attempt()), PATTERN, ROOT);
    expect(stats.recentSuccessRate).toBeCloseTo(0.5);
    expect(stats.abandons).toBe(1);
  });

  it('points out the weakest note and its tendency', () => {
    const stats = vocaliseStats(progressWith(failed(), failed(), attempt()), PATTERN, ROOT);
    expect(stats.weakNote).toEqual({ index: 1, accuracy: 1 / 3, tendency: 'flat' });
  });

  it('reports no weak note when every note is reliable', () => {
    expect(vocaliseStats(progressWith(attempt(), attempt()), PATTERN, ROOT).weakNote).toBeNull();
  });
});
