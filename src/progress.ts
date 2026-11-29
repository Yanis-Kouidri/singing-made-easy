import type { HoldExercise } from './exercise';

/**
 * Practice history, stored in the browser's localStorage. Each finished
 * or abandoned exercise is an attempt; a note's level is derived from
 * its most recent attempts so that progress shows quickly.
 */

export type Outcome = 'success' | 'abandoned';

export interface Attempt {
  /** Epoch milliseconds. */
  date: number;
  midi: number;
  tolerance: number;
  outcome: Outcome;
  /** Share of sung time spent in tune (0–1). */
  accuracy: number;
  /** Mean signed deviation in cents: positive = sharp. */
  meanCents: number;
  /** Seconds to first reach the note, or null if never in tune. */
  timeToPitch: number | null;
  bestStreak: number;
}

export interface Progress {
  version: typeof PROGRESS_VERSION;
  attempts: Attempt[];
}

/** Bump when the stored shape changes, and migrate in `parseProgress`. */
export const PROGRESS_VERSION = 1;
/** Oldest attempts are dropped beyond this, to keep storage small. */
export const MAX_ATTEMPTS = 5000;
/** A note's level only considers its latest attempts. */
export const RECENT_ATTEMPTS = 5;
/** Attempts needed before a note can count as mastered. */
export const MIN_ATTEMPTS_FOR_MASTERY = 3;
/** Below this mean deviation (in cents), a note counts as centred. */
const TENDENCY_THRESHOLD = 15;

const STORAGE_KEY = 'sme-progress';

export function emptyProgress(): Progress {
  return { version: PROGRESS_VERSION, attempts: [] };
}

/** Reads stored progress, falling back to an empty history if unusable. */
export function parseProgress(json: string | null): Progress {
  if (!json) return emptyProgress();
  try {
    const data = JSON.parse(json);
    if (data?.version === PROGRESS_VERSION && Array.isArray(data.attempts)) {
      return { version: PROGRESS_VERSION, attempts: data.attempts.filter(isAttempt) };
    }
  } catch {
    // Corrupt data: start over rather than break the app.
  }
  return emptyProgress();
}

function isAttempt(a: unknown): a is Attempt {
  const x = a as Attempt;
  return (
    typeof x?.date === 'number' &&
    typeof x.midi === 'number' &&
    typeof x.tolerance === 'number' &&
    (x.outcome === 'success' || x.outcome === 'abandoned') &&
    typeof x.accuracy === 'number' &&
    typeof x.meanCents === 'number' &&
    (x.timeToPitch === null || typeof x.timeToPitch === 'number') &&
    typeof x.bestStreak === 'number'
  );
}

export function loadProgress(): Progress {
  try {
    return parseProgress(localStorage.getItem(STORAGE_KEY));
  } catch {
    return emptyProgress(); // storage unavailable (private browsing…)
  }
}

export function saveProgress(progress: Progress): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
  } catch {
    // Storage unavailable or full: progress is simply not kept.
  }
}

export function attemptFromExercise(
  ex: HoldExercise,
  midi: number,
  outcome: Outcome,
  date = Date.now(),
): Attempt {
  return {
    date,
    midi,
    tolerance: ex.toleranceCents,
    outcome,
    accuracy: ex.accuracy,
    meanCents: ex.meanSignedDeviation,
    timeToPitch: ex.timeToPitch,
    bestStreak: ex.bestStreak,
  };
}

export function addAttempt(progress: Progress, attempt: Attempt): Progress {
  return { ...progress, attempts: [...progress.attempts, attempt].slice(-MAX_ATTEMPTS) };
}

export type Level = 'new' | 'difficult' | 'learning' | 'mastered';
export type Tendency = 'sharp' | 'flat' | 'centered';

export interface NoteStats {
  midi: number;
  attempts: number;
  abandons: number;
  level: Level;
  /** Mean accuracy over recent attempts (0–1), or null if none. */
  recentAccuracy: number | null;
  /** Mean time to reach the note over recent attempts, or null. */
  recentTimeToPitch: number | null;
  tendency: Tendency | null;
}

export function noteStats(progress: Progress, midi: number): NoteStats {
  const all = progress.attempts.filter((a) => a.midi === midi);
  const recent = all.slice(-RECENT_ATTEMPTS);
  const times = recent.map((a) => a.timeToPitch).filter((t): t is number => t !== null);
  const meanCents = mean(recent.map((a) => a.meanCents));

  return {
    midi,
    attempts: all.length,
    abandons: all.filter((a) => a.outcome === 'abandoned').length,
    level: levelOf(recent),
    recentAccuracy: mean(recent.map((a) => a.accuracy)),
    recentTimeToPitch: mean(times),
    tendency:
      meanCents === null
        ? null
        : meanCents > TENDENCY_THRESHOLD
          ? 'sharp'
          : meanCents < -TENDENCY_THRESHOLD
            ? 'flat'
            : 'centered',
  };
}

function levelOf(recent: Attempt[]): Level {
  return levelFromScores(recent.map((a) => (a.outcome === 'abandoned' ? 0 : withToleranceBonus(a.accuracy, a.tolerance))));
}

/**
 * Level from the scores (0–1) of the latest attempts. Shared by every
 * exercise so that "mastered" means the same thing everywhere.
 */
export function levelFromScores(scores: number[]): Level {
  if (scores.length === 0) return 'new';
  const score = mean(scores)!;
  if (score >= 0.75 && scores.length >= MIN_ATTEMPTS_FOR_MASTERY) return 'mastered';
  if (score >= 0.45) return 'learning';
  return 'difficult';
}

/** A tighter tolerance earns a bonus; the result is capped at 1. */
export function withToleranceBonus(score: number, tolerance: number): number {
  const bonus = tolerance <= 10 ? 1.3 : tolerance <= 25 ? 1.15 : 1;
  return Math.min(1, score * bonus);
}

export function mean(values: number[]): number | null {
  return values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null;
}
