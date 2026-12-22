import { FREE_TOLERANCE, NoteFollower, describePitch, gaugePosition } from '../freeSinging';
import type { Playback } from '../tone';
import { setHint, ui } from '../ui';
import type { AppContext, ExerciseController, Frame, GraphSetup } from './types';

/** Free singing: no target, no score; the page shows the note being sung. */
export class FreeController implements ExerciseController {
  private readonly ctx: AppContext;
  private running = false;
  private readonly follower = new NoteFollower();

  constructor(ctx: AppContext) {
    this.ctx = ctx;
  }

  get busy(): boolean {
    return this.running;
  }

  get muted(): boolean {
    return false;
  }

  tolerance(): number {
    return FREE_TOLERANCE;
  }

  follow(freq: number | null): void {
    if (this.running) this.follower.update(freq);
  }

  /** The followed note; before anything is sung, the middle of the voice range. */
  target(): number {
    const { low, high } = this.ctx.range();
    return this.follower.note ?? Math.round((low + high) / 2);
  }

  canPlayReference(): boolean {
    return false;
  }

  reference(): Playback {
    return { stop() {}, ended: Promise.resolve() };
  }

  async start(): Promise<void> {
    if (!(await this.ctx.prepareRun())) return;
    this.follower.note = null;
    this.ctx.graph.clear();
    this.running = true;
    this.ctx.render();
    setHint('Chante ce que tu veux…');
  }

  stop(): void {
    this.running = false;
  }

  reset(): void {
    this.running = false;
  }

  onFrame(): void {}

  render(): void {
    ui.tuner.hidden = false;
    this.renderGauge(null);
  }

  renderLive(frame: Frame): void {
    if (!this.running) return;
    this.renderGauge(frame.cents);
    if (frame.cents === null) setHint('Chante ce que tu veux…');
    else setHint(...describePitch(this.target(), frame.cents));
  }

  graphSetup(): GraphSetup {
    return { view: { windowSeconds: 8, lookAhead: 0, followVoice: { center: this.target() } }, targets: [] };
  }

  onVoiceChange(): void {}

  selectTile(): void {}

  practiseSelected(): void {}

  private renderGauge(cents: number | null): void {
    ui.tunerNeedle.hidden = cents === null;
    if (cents === null) return;
    ui.tunerNeedle.style.left = `${gaugePosition(cents) * 100}%`;
    ui.tunerNeedle.classList.toggle('good', Math.abs(cents) <= FREE_TOLERANCE);
  }
}
