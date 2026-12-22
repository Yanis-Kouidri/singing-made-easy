import { freqToMidi } from '../music';
import { CUSTOM, clampRoot } from '../settings';
import { setHint, setProgress } from '../ui';
import { closestVoiceType, formatRange } from '../voices';
import type { AppContext, Frame } from './types';

type Phase = 'idle' | 'low' | 'high';

/** Seconds of voice needed for each note. */
const TEST_SECONDS = 1.5;

/**
 * Vocal range test: the singer holds their lowest comfortable note, then
 * their highest. The result becomes a custom voice range.
 */
export class RangeTestController {
  private readonly ctx: AppContext;
  private phase: Phase = 'idle';
  private samples: number[] = [];
  /** Seconds of voice heard on the current note. */
  private voicedTime = 0;
  private low = 0;
  private ignoreUntil = 0;

  constructor(ctx: AppContext) {
    this.ctx = ctx;
  }

  get busy(): boolean {
    return this.phase !== 'idle';
  }

  async start(): Promise<void> {
    if (!(await this.ctx.prepareRun())) return;
    this.samples = [];
    this.voicedTime = 0;
    this.ctx.graph.clear();
    this.setPhase('low');
  }

  stop(): void {
    this.phase = 'idle';
  }

  onFrame(frame: Frame): void {
    if (!this.busy || !frame.freq || frame.t < this.ignoreUntil) return;
    const midi = freqToMidi(frame.freq);
    // For the high note, ignore anything that still sounds like the low one.
    if (this.phase === 'high' && midi < this.low + 3) return;

    this.samples.push(midi);
    this.voicedTime += frame.dt;
    if (this.voicedTime < TEST_SECONDS) return;

    if (this.phase === 'low') {
      this.low = median(this.samples);
      this.samples = [];
      this.voicedTime = 0;
      this.ignoreUntil = frame.t + 1; // give the singer time to take a breath
      this.setPhase('high');
    } else {
      this.finish(this.low, median(this.samples));
    }
  }

  render(): void {
    if (this.phase === 'low') {
      setHint('Test 1/2 : chante ta note la plus grave, confortable et sans forcer, et tiens-la…');
    }
    if (this.phase === 'high') {
      setHint('Test 2/2 : maintenant ta note la plus aiguë, toujours sans forcer, et tiens-la…');
    }
  }

  renderLive(): void {
    if (!this.busy) return;
    setProgress(this.voicedTime / TEST_SECONDS, this.phase === 'low' ? 'Étape 1/2' : 'Étape 2/2');
  }

  private finish(lowMidi: number, highMidi: number): void {
    const low = Math.round(lowMidi);
    const high = Math.round(highMidi);
    if (high - low < 5) {
      this.setPhase('idle');
      setHint('Les deux notes étaient trop proches. Relance le test en allant un peu plus loin.', 'warn');
      return;
    }
    // On a wide enough range, keep a semitone of margin on each side.
    const margin = high - low >= 9 ? 1 : 0;
    const { settings } = this.ctx;
    settings.customRange = { low: low + margin, high: high - margin };
    settings.voice = CUSTOM;
    settings.targetMidi = settings.customRange.low;
    settings.vocaliseRoot = clampRoot(settings, settings.customRange.low);
    this.ctx.saveSettings();
    this.setPhase('idle');
    const closest = closestVoiceType({ low, high });
    setHint(
      `Ta zone : ${formatRange({ low, high })}. Ta voix est proche d'une voix de ${closest.label.toLowerCase()}.`,
      'good',
    );
  }

  private setPhase(next: Phase): void {
    this.phase = next;
    this.ctx.render();
  }
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1];
}
