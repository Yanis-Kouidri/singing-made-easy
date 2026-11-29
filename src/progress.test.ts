import { afterEach, describe, expect, it, vi } from 'vitest';
import { HoldExercise } from './exercise';
import {
  MAX_ATTEMPTS,
  PROGRESS_VERSION,
  addAttempt,
  attemptFromExercise,
  emptyProgress,
  loadProgress,
  noteStats,
  parseProgress,
  saveProgress,
  type Attempt,
  type Progress,
} from './progress';

const G2 = 43;

function attempt(overrides: Partial<Attempt> = {}): Attempt {
  return {
    date: 0,
    midi: G2,
    tolerance: 50,
    outcome: 'success',
    accuracy: 0.9,
    meanCents: 0,
    timeToPitch: 1,
    bestStreak: 3,
    ...overrides,
  };
}

function progressWith(...attempts: Attempt[]): Progress {
  return attempts.reduce(addAttempt, emptyProgress());
}

describe('parseProgress', () => {
  it('reads a stored history', () => {
    const stored = { version: PROGRESS_VERSION, attempts: [attempt()] };
    expect(parseProgress(JSON.stringify(stored))).toEqual(stored);
  });

  it.each([
    ['nothing stored', null],
    ['corrupt JSON', '{oops'],
    ['an unknown version', JSON.stringify({ version: 999, attempts: [attempt()] })],
    ['a wrong shape', JSON.stringify({ version: PROGRESS_VERSION, attempts: 'nope' })],
  ])('starts empty with %s', (_case, json) => {
    expect(parseProgress(json)).toEqual(emptyProgress());
  });

  it('drops malformed attempts and keeps the valid ones', () => {
    const json = JSON.stringify({ version: PROGRESS_VERSION, attempts: [attempt(), { midi: 'G2' }, null] });
    expect(parseProgress(json).attempts).toEqual([attempt()]);
  });
});

describe('loadProgress / saveProgress', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('round-trips through localStorage', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    });
    const progress = progressWith(attempt());
    saveProgress(progress);
    expect(loadProgress()).toEqual(progress);
  });

  it('survives an unavailable storage', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    });
    expect(() => saveProgress(emptyProgress())).not.toThrow();
    expect(loadProgress()).toEqual(emptyProgress());
  });
});

describe('addAttempt', () => {
  it('appends without mutating and caps the history', () => {
    const start = emptyProgress();
    const next = addAttempt(start, attempt());
    expect(start.attempts).toHaveLength(0);
    expect(next.attempts).toHaveLength(1);

    let full = { ...start, attempts: Array.from({ length: MAX_ATTEMPTS }, (_, i) => attempt({ date: i })) };
    full = addAttempt(full, attempt({ date: MAX_ATTEMPTS }));
    expect(full.attempts).toHaveLength(MAX_ATTEMPTS);
    expect(full.attempts[0].date).toBe(1);
    expect(full.attempts.at(-1)!.date).toBe(MAX_ATTEMPTS);
  });
});

describe('attemptFromExercise', () => {
  it('captures the exercise results', () => {
    const ex = new HoldExercise(25, 3);
    ex.update(0.5, null);
    ex.update(0.5, -20);
    expect(attemptFromExercise(ex, G2, 'abandoned', 123)).toEqual({
      date: 123,
      midi: G2,
      tolerance: 25,
      outcome: 'abandoned',
      accuracy: 1,
      meanCents: -20,
      timeToPitch: 1,
      bestStreak: 0.5,
    });
  });
});

describe('noteStats', () => {
  it('reports an untouched note as new', () => {
    expect(noteStats(emptyProgress(), G2)).toEqual({
      midi: G2,
      attempts: 0,
      abandons: 0,
      level: 'new',
      recentAccuracy: null,
      recentTimeToPitch: null,
      tendency: null,
    });
  });

  it('only counts attempts on that note', () => {
    const stats = noteStats(progressWith(attempt(), attempt({ midi: 44 })), G2);
    expect(stats.attempts).toBe(1);
  });

  it('needs several good attempts before mastery', () => {
    expect(noteStats(progressWith(attempt()), G2).level).toBe('learning');
    expect(noteStats(progressWith(attempt(), attempt()), G2).level).toBe('learning');
    expect(noteStats(progressWith(attempt(), attempt(), attempt()), G2).level).toBe('mastered');
  });

  it('marks abandoned or inaccurate notes as difficult', () => {
    expect(noteStats(progressWith(attempt({ outcome: 'abandoned' })), G2).level).toBe('difficult');
    expect(noteStats(progressWith(attempt({ accuracy: 0.3 })), G2).level).toBe('difficult');
  });

  it('rewards a tighter tolerance', () => {
    const loose = attempt({ accuracy: 0.7, tolerance: 50 });
    const tight = attempt({ accuracy: 0.7, tolerance: 10 });
    expect(noteStats(progressWith(loose, loose, loose), G2).level).toBe('learning');
    expect(noteStats(progressWith(tight, tight, tight), G2).level).toBe('mastered');
  });

  it('judges the level on recent attempts only', () => {
    const early = Array.from({ length: 5 }, () => attempt({ outcome: 'abandoned', accuracy: 0.1 }));
    const recent = Array.from({ length: 5 }, () => attempt());
    const stats = noteStats(progressWith(...early, ...recent), G2);
    expect(stats.level).toBe('mastered');
    expect(stats.attempts).toBe(10);
    expect(stats.abandons).toBe(5);
    expect(stats.recentAccuracy).toBeCloseTo(0.9);
  });

  it('averages the time to pitch over attempts that reached the note', () => {
    const stats = noteStats(progressWith(attempt({ timeToPitch: 1 }), attempt({ timeToPitch: null }), attempt({ timeToPitch: 2 })), G2);
    expect(stats.recentTimeToPitch).toBeCloseTo(1.5);
  });

  it.each([
    [30, 'sharp'],
    [-30, 'flat'],
    [10, 'centered'],
  ] as const)('reads a mean deviation of %i cents as %s', (meanCents, tendency) => {
    expect(noteStats(progressWith(attempt({ meanCents })), G2).tendency).toBe(tendency);
  });
});
