import type { GraphView, PitchGraph, TargetNote } from '../graph';
import type { Settings } from '../settings';
import type { Range } from '../voices';

/** What the app shares with each controller. */
export interface AppContext {
  readonly settings: Settings;
  saveSettings(): void;
  range(): Range;
  readonly graph: PitchGraph;
  /** Re-renders the whole UI. */
  render(): void;
  /** Resolves to the audio context once audio (and the microphone, if asked) is ready. */
  ensureAudio(withMic: boolean): Promise<AudioContext | null>;
  /** Plays the active exercise's reference (note or pattern) and waits for it to end. */
  playReference(): Promise<void>;
  /** True while a reference plays: the microphone may pick it up. */
  readonly referencePlaying: boolean;
}

/** One real-time reading, compared with the current target note. */
export interface Frame {
  /** Seconds on the `performance.now()` clock. */
  t: number;
  /** Seconds since the previous frame. */
  dt: number;
  /** Sung frequency in Hz, or null for silence or while the mic is ignored. */
  freq: number | null;
  /** Distance to the target in cents (octave-folded), or null. */
  cents: number | null;
}

/** Target notes drawn by the pitch graph during a run. */
export interface GraphSetup {
  view: GraphView;
  targets: TargetNote[];
}

/**
 * One exercise: its settings panel, its run, its results and its
 * progress map. The app owns audio, the real-time loop and shared UI.
 */
export interface ExerciseController {
  /** A run is in progress: settings are locked and Start becomes Stop. */
  readonly busy: boolean;
  /** The microphone must be ignored (e.g. while the pattern plays). */
  readonly muted: boolean;
  /** The note the singer is compared with right now. */
  target(): number;
  /** Called with each sung frequency before the frame is built, e.g. to follow the voice. */
  follow?(freq: number | null): void;
  /** Cents counted as in tune; defaults to the tolerance setting. */
  tolerance?(): number;
  canPlayReference(): boolean;
  /** The reference playing now can be cut short with the "listen" button. */
  canStopReference?(): boolean;
  /** Cuts the reference short; the next one starts from the beginning. */
  stopReference?(): void;
  /** Text of the "listen" button, when the exercise names its reference itself. */
  referenceLabel?(): string;
  /** Plays the reference sound; resolves when it has finished. */
  reference(audio: AudioContext): Promise<void>;
  start(): Promise<void>;
  /** Stops the run, recording it as abandoned if the singer sang enough. */
  stop(): void;
  /** Leaves the exercise without recording anything. */
  reset(): void;
  onFrame(frame: Frame): void;
  render(busy: boolean): void;
  renderLive(frame: Frame): void;
  /** Targets for the graph during a run, or null to show the current target. */
  graphSetup(): GraphSetup | null;
  /** The voice range changed: move back to its lowest note. */
  onVoiceChange(): void;
  selectTile(midi: number): void;
  practiseSelected(): void;
}

/** Shorter attempts are ignored when abandoned (e.g. a misclick). */
export const MIN_VOICED_SECONDS_TO_RECORD = 0.5;
