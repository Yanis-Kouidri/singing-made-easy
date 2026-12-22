import { RECENT_ATTEMPTS, levelFromScores, mean, withToleranceBonus, type Level, type Tendency } from './progress';
import type { NoteResult, PatternRun } from './vocalise';

/**
 * Vocalise history, tracked per pattern and starting note, separately
 * from the hold-a-note progress. Stored in the browser's localStorage.
 */

export type VocaliseOutcome = 'success' | 'failed' | 'abandoned';

export interface VocaliseAttempt {
  /** Epoch milliseconds. */
  date: number;
  patternId: string;
  root: number;
  tolerance: number;
  noteDuration: number;
  outcome: VocaliseOutcome;
  notes: Pick<NoteResult, 'accuracy' | 'meanCents' | 'reached'>[];
}

export interface VocaliseProgress {
  version: typeof VOCALISE_PROGRESS_VERSION;
  attempts: VocaliseAttempt[];
}

/** Bump when the stored shape changes, and migrate in `parseVocaliseProgress`. */
export const VOCALISE_PROGRESS_VERSION = 1;
export const MAX_VOCALISE_ATTEMPTS = 5000;
/** Below this average accuracy, a note of the pattern is flagged as weak. */
const WEAK_NOTE_ACCURACY = 0.8;
const TENDENCY_THRESHOLD = 15;
/** Score of a glide whose notes were all reached but whose voice broke: never enough for mastery. */
const BROKEN_GLIDE_SCORE = 0.7;

const STORAGE_KEY = 'sme-vocalise-progress';

export function emptyVocaliseProgress(): VocaliseProgress {
  return { version: VOCALISE_PROGRESS_VERSION, attempts: [] };
}

export function parseVocaliseProgress(json: string | null): VocaliseProgress {
  if (!json) return emptyVocaliseProgress();
  try {
    const data = JSON.parse(json);
    if (data?.version === VOCALISE_PROGRESS_VERSION && Array.isArray(data.attempts)) {
      return { version: VOCALISE_PROGRESS_VERSION, attempts: data.attempts.filter(isAttempt) };
    }
  } catch {
    // Corrupt data: start over rather than break the app.
  }
  return emptyVocaliseProgress();
}

function isAttempt(a: unknown): a is VocaliseAttempt {
  const x = a as VocaliseAttempt;
  return (
    typeof x?.date === 'number' &&
    typeof x.patternId === 'string' &&
    typeof x.root === 'number' &&
    typeof x.tolerance === 'number' &&
    typeof x.noteDuration === 'number' &&
    (x.outcome === 'success' || x.outcome === 'failed' || x.outcome === 'abandoned') &&
    Array.isArray(x.notes) &&
    x.notes.every(
      (n) =>
        typeof n?.accuracy === 'number' &&
        typeof n.reached === 'boolean' &&
        (n.meanCents === null || typeof n.meanCents === 'number'),
    )
  );
}

export function loadVocaliseProgress(): VocaliseProgress {
  try {
    return parseVocaliseProgress(localStorage.getItem(STORAGE_KEY));
  } catch {
    return emptyVocaliseProgress();
  }
}

export function saveVocaliseProgress(progress: VocaliseProgress): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
  } catch {
    // Storage unavailable or full: progress is simply not kept.
  }
}

export function attemptFromRun(
  run: PatternRun,
  patternId: string,
  root: number,
  abandoned: boolean,
  date = Date.now(),
): VocaliseAttempt {
  return {
    date,
    patternId,
    root,
    tolerance: run.toleranceCents,
    noteDuration: run.noteDuration,
    outcome: abandoned ? 'abandoned' : run.success ? 'success' : 'failed',
    notes: run.results.map(({ accuracy, meanCents, reached }) => ({ accuracy, meanCents, reached })),
  };
}

export function addVocaliseAttempt(progress: VocaliseProgress, attempt: VocaliseAttempt): VocaliseProgress {
  return { ...progress, attempts: [...progress.attempts, attempt].slice(-MAX_VOCALISE_ATTEMPTS) };
}

export interface WeakNote {
  /** Position in the pattern, from 0. */
  index: number;
  accuracy: number;
  tendency: Tendency | null;
}

export interface VocaliseStats {
  root: number;
  attempts: number;
  abandons: number;
  level: Level;
  /** Share of recent attempts sung entirely in tune (0–1), or null if none. */
  recentSuccessRate: number | null;
  /** The pattern's least accurate note recently, if it needs work. */
  weakNote: WeakNote | null;
  /** Recently, every note of a glide was reached but the voice stopped or cracked on the way. */
  brokenGlide: boolean;
}

export function vocaliseStats(progress: VocaliseProgress, patternId: string, root: number): VocaliseStats {
  const all = progress.attempts.filter((a) => a.patternId === patternId && a.root === root);
  const recent = all.slice(-RECENT_ATTEMPTS);

  return {
    root,
    attempts: all.length,
    abandons: all.filter((a) => a.outcome === 'abandoned').length,
    level: levelFromScores(recent.map(attemptScore)),
    recentSuccessRate: mean(recent.map((a) => (a.outcome === 'success' ? 1 : 0))),
    weakNote: weakNote(recent),
    brokenGlide: recent.some(isBrokenGlide),
  };
}

/** Reaching every note is a success, unless the voice broke in a glide. */
function isBrokenGlide(a: VocaliseAttempt): boolean {
  return a.outcome === 'failed' && a.notes.length > 0 && a.notes.every((n) => n.reached);
}

/** Share of the pattern's notes reached; abandoning scores 0. */
function attemptScore(a: VocaliseAttempt): number {
  if (a.outcome === 'abandoned' || a.notes.length === 0) return 0;
  if (isBrokenGlide(a)) return BROKEN_GLIDE_SCORE;
  return withToleranceBonus(a.notes.filter((n) => n.reached).length / a.notes.length, a.tolerance);
}

function weakNote(recent: VocaliseAttempt[]): WeakNote | null {
  const sung = recent.filter((a) => a.outcome !== 'abandoned');
  if (sung.length === 0) return null;
  const length = Math.min(...sung.map((a) => a.notes.length));

  let weakest: WeakNote | null = null;
  for (let index = 0; index < length; index++) {
    const accuracy = mean(sung.map((a) => a.notes[index].accuracy))!;
    if (accuracy >= WEAK_NOTE_ACCURACY || (weakest && accuracy >= weakest.accuracy)) continue;
    const cents = mean(sung.map((a) => a.notes[index].meanCents).filter((c): c is number => c !== null));
    weakest = {
      index,
      accuracy,
      tendency:
        cents === null
          ? null
          : cents > TENDENCY_THRESHOLD
            ? 'sharp'
            : cents < -TENDENCY_THRESHOLD
              ? 'flat'
              : 'centered',
    };
  }
  return weakest;
}
