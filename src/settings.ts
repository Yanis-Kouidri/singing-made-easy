import { SONG_MODES, SONG_TEMPOS, type SongMode } from './repertoire';
import { SONGS, songById } from './songs';
import { PATTERNS, TEMPOS, patternById, rootRange } from './vocalise';
import { VOICE_TYPES, clampToRange, type Range } from './voices';

/** User settings, persisted in the browser's localStorage. */

export type Exercise = 'hold' | 'vocalise' | 'free' | 'repertoire';
const EXERCISES: readonly Exercise[] = ['hold', 'vocalise', 'free', 'repertoire'];

export interface Settings {
  exercise: Exercise;
  /** Id of one of VOICE_TYPES, or CUSTOM for the measured range. */
  voice: string;
  customRange: Range | null;
  targetMidi: number;
  tolerance: number;
  goal: number;
  patternId: string;
  /** Seconds per note in a vocalise. */
  noteDuration: number;
  /** Starting note of the vocalise pattern. */
  vocaliseRoot: number;
  /** Song picked in the repertoire. */
  songId: string;
  /** Semitones the singer moved the song away from its automatic key. */
  songOffset: number;
  songMode: SongMode;
  /** Tempo of rhythm mode, in beats per minute. */
  songTempo: number;
  /** Play the melody while singing in rhythm mode. */
  songGuide: boolean;
}

export const CUSTOM = 'custom';
const STORAGE_KEY = 'sme-settings';
/** Voice ids used by earlier versions, mapped to the current ones. */
const LEGACY_VOICE_IDS: Record<string, string> = { basse: 'bass', baryton: 'baritone' };

export function loadSettings(): Settings {
  const defaults: Settings = {
    exercise: 'hold',
    voice: 'bass',
    customRange: null,
    targetMidi: 0,
    tolerance: 50,
    goal: 3,
    patternId: PATTERNS[0].id,
    noteDuration: TEMPOS[0].seconds,
    vocaliseRoot: 0,
    songId: SONGS[0].id,
    songOffset: 0,
    songMode: 'step',
    songTempo: SONG_TEMPOS[0].bpm,
    songGuide: false,
  };
  let s = defaults;
  try {
    s = { ...defaults, ...JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') };
  } catch {
    // Unreadable data: fall back to the defaults.
  }
  s.voice = LEGACY_VOICE_IDS[s.voice] ?? s.voice;
  if (s.voice !== CUSTOM && !VOICE_TYPES.some((v) => v.id === s.voice)) s.voice = defaults.voice;
  if (!EXERCISES.includes(s.exercise)) s.exercise = defaults.exercise;
  s.patternId = patternById(s.patternId).id;
  if (!TEMPOS.some((t) => t.seconds === s.noteDuration)) s.noteDuration = defaults.noteDuration;
  const r = rangeFor(s);
  if (s.targetMidi < r.low || s.targetMidi > r.high) s.targetMidi = r.low;
  s.vocaliseRoot = clampRoot(s, s.vocaliseRoot);
  s.songId = songById(s.songId).id;
  if (!Number.isInteger(s.songOffset)) s.songOffset = 0;
  if (!SONG_MODES.includes(s.songMode)) s.songMode = defaults.songMode;
  if (!SONG_TEMPOS.some((t) => t.bpm === s.songTempo)) s.songTempo = defaults.songTempo;
  s.songGuide = s.songGuide === true;
  return s;
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  } catch {
    // Storage unavailable (private browsing…): not a problem.
  }
}

export function rangeFor(s: Settings): Range {
  if (s.voice === CUSTOM && s.customRange) return s.customRange;
  return VOICE_TYPES.find((v) => v.id === s.voice) ?? VOICE_TYPES[0];
}

/** Keeps the vocalise root where the whole pattern fits the voice range. */
export function clampRoot(s: Settings, root: number): number {
  const roots = rootRange(rangeFor(s), patternById(s.patternId));
  return roots ? clampToRange(roots, root) : rangeFor(s).low;
}
