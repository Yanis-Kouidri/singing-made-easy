import { noteName, octaveOf } from './music';

/** A note the singer should hold between `start` and `end` (seconds). */
export interface TargetNote {
  start: number;
  end: number;
  midi: number;
  /** In a glide, the note reached at `end`; its segments are drawn joined together. */
  toMidi?: number;
}

interface Point {
  t: number;
  /** Sung pitch as a (fractional) MIDI number, or null for silence. */
  midi: number | null;
  inTune: boolean;
}

export interface GraphView {
  /** Seconds of time shown across the chart. */
  windowSeconds: number;
  /** Seconds of upcoming targets shown to the right of "now". */
  lookAhead: number;
  /**
   * Fit the vertical scale to the visible voice curve instead of the
   * targets, around `center` (MIDI) while nothing is heard.
   */
  followVoice?: { center: number };
}

/** Semitones shown above and below the target notes. */
const MARGIN_SEMITONES = 3;
/** Smallest number of semitones shown when following the voice. */
const MIN_FOLLOW_SPAN = 8;
const LABEL_WIDTH = 52;

/**
 * Scrolling chart of the voice against the target notes, drawn as steps
 * with their tolerance band. With a look-ahead, upcoming notes appear to
 * the right of a "now" line, like a piano roll.
 */
export class PitchGraph {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private points: Point[] = [];
  private targets: TargetNote[] = [];
  private view: GraphView = { windowSeconds: 6, lookAhead: 0 };
  private colors = readColors();

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    new ResizeObserver(() => this.resize()).observe(canvas);
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      this.colors = readColors();
    });
    this.resize();
  }

  setView(view: GraphView): void {
    this.view = view;
  }

  setTargets(targets: TargetNote[]): void {
    this.targets = targets;
  }

  push(t: number, midi: number | null, inTune: boolean): void {
    this.points.push({ t, midi, inTune });
    const cutoff = t - this.view.windowSeconds - 0.5;
    while (this.points.length && this.points[0].t < cutoff) this.points.shift();
  }

  clear(): void {
    this.points = [];
  }

  draw(now: number, toleranceCents: number): void {
    const { ctx, colors } = this;
    const { windowSeconds, lookAhead } = this.view;
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const plotW = w - LABEL_WIDTH;
    ctx.clearRect(0, 0, w, h);
    const scale = this.verticalScale(now);
    if (!scale) return;
    const { low, high } = scale;
    const y = (midi: number) => 8 + ((high - midi) / (high - low)) * (h - 16);
    const clampMidi = (midi: number) => Math.max(low, Math.min(high, midi));

    const nowX = LABEL_WIDTH + plotW * (1 - lookAhead / windowSeconds);
    const x = (t: number) => nowX - ((now - t) / windowSeconds) * plotW;
    const visible = (n: TargetNote) => x(n.end) >= LABEL_WIDTH && x(n.start) <= w;
    const shown = this.targets.filter(visible);
    const targetMidis = new Set(shown.map((n) => n.midi));

    // One line per semitone, labelled with the note name.
    ctx.textBaseline = 'middle';
    for (let midi = Math.ceil(low); midi <= high; midi++) {
      const yy = Math.round(y(midi)) + 0.5;
      const isTarget = targetMidis.has(midi);
      ctx.strokeStyle = colors.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(LABEL_WIDTH, yy);
      ctx.lineTo(w, yy);
      ctx.stroke();

      ctx.fillStyle = isTarget ? colors.target : colors.muted;
      ctx.font = `${isTarget ? 600 : 400} 12px system-ui, sans-serif`;
      ctx.fillText(`${noteName(midi).solfege}${octaveOf(midi)}`, 6, yy);
    }

    // Target steps: tolerance band and centre line.
    const band = toleranceCents / 100;
    for (const n of shown) {
      const x0 = Math.max(LABEL_WIDTH, x(n.start));
      // A small gap keeps repeated notes apart.
      const x1 = Math.min(w, x(n.end) - (n.toMidi === undefined ? 2 : 0));
      const slope = ((n.toMidi ?? n.midi) - n.midi) / (x(n.end) - x(n.start));
      const midiAt = (px: number) => (slope === 0 ? n.midi : n.midi + slope * (px - x(n.start)));
      // Slides are not judged against the line, so they have no band.
      if (slope === 0) {
        ctx.fillStyle = colors.band;
        ctx.fillRect(x0, y(n.midi + band), x1 - x0, y(n.midi - band) - y(n.midi + band));
      }
      ctx.strokeStyle = colors.target;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x0, y(midiAt(x0)));
      ctx.lineTo(x1, y(midiAt(x1)));
      ctx.stroke();
    }

    if (lookAhead > 0) {
      ctx.strokeStyle = colors.muted;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(nowX, 0);
      ctx.lineTo(nowX, h);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Voice curve, broken during silences.
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    let prev: Point | null = null;
    for (const p of this.points) {
      if (p.midi !== null && prev !== null && prev.midi !== null) {
        ctx.strokeStyle = p.inTune ? colors.good : colors.off;
        ctx.beginPath();
        ctx.moveTo(x(prev.t), y(clampMidi(prev.midi)));
        ctx.lineTo(x(p.t), y(clampMidi(p.midi)));
        ctx.stroke();
      }
      prev = p;
    }

    // "Where I am now" dot.
    const last = this.points.at(-1);
    if (last && last.midi !== null && now - last.t < 0.2) {
      ctx.fillStyle = last.inTune ? colors.good : colors.off;
      ctx.beginPath();
      ctx.arc(x(last.t), y(clampMidi(last.midi)), 6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /** Lowest and highest MIDI numbers shown, or null when there is nothing to show. */
  private verticalScale(now: number): { low: number; high: number } | null {
    const follow = this.view.followVoice;
    if (!follow) {
      if (this.targets.length === 0) return null;
      const midis = this.targets.map((n) => n.midi);
      return { low: Math.min(...midis) - MARGIN_SEMITONES, high: Math.max(...midis) + MARGIN_SEMITONES };
    }
    const sung = this.points
      .filter((p) => p.midi !== null && now - p.t <= this.view.windowSeconds)
      .map((p) => p.midi!);
    let low = sung.length ? Math.floor(Math.min(...sung)) - 2 : follow.center;
    let high = sung.length ? Math.ceil(Math.max(...sung)) + 2 : follow.center;
    const missing = MIN_FOLLOW_SPAN - (high - low);
    if (missing > 0) {
      low -= Math.floor(missing / 2);
      high += Math.ceil(missing / 2);
    }
    return { low, high };
  }

  private resize(): void {
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(this.canvas.clientWidth * dpr);
    this.canvas.height = Math.round(this.canvas.clientHeight * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
}

function readColors() {
  const style = getComputedStyle(document.documentElement);
  const v = (name: string) => style.getPropertyValue(name).trim();
  return {
    grid: v('--grid'),
    muted: v('--text-muted'),
    target: v('--text'),
    band: v('--good-soft'),
    good: v('--good'),
    off: v('--off'),
  };
}
