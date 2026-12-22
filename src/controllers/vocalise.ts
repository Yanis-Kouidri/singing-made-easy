import { GlideRun, glideSegments, type GlideBreak } from '../glide';
import type { TargetNote } from '../graph';
import { freqToMidi, midiToFreq } from '../music';
import { noteLabel, renderNoteMap, renderVocaliseDetails } from '../progressView';
import { clampRoot } from '../settings';
import { playGlide, playSequence, playTicks, together, type Playback } from '../tone';
import { directionHint, formatNumber, setHint, setProgress, ui } from '../ui';
import {
  PATTERNS,
  TEMPOS,
  VocaliseRun,
  patternById,
  patternNotes,
  rootRange,
  type NoteResult,
  type PatternRun,
} from '../vocalise';
import {
  addVocaliseAttempt,
  attemptFromRun,
  loadVocaliseProgress,
  saveVocaliseProgress,
  vocaliseStats,
} from '../vocaliseProgress';
import type { Range } from '../voices';
import {
  MIN_VOICED_SECONDS_TO_RECORD,
  type AppContext,
  type ExerciseController,
  type Frame,
  type GraphSetup,
} from './types';

/** Listen to the pattern, count-in, sing it, results. */
type Phase = 'idle' | 'listen' | 'countdown' | 'singing' | 'done';

/** A vocalise in progress, timed on the `performance.now()` clock in seconds. */
interface Session {
  notes: number[];
  noteDuration: number;
  countdownStart: number;
  singStart: number;
  targets: TargetNote[];
  run: PatternRun;
  playback: Playback;
}

const COUNT_IN_BEATS = 3;

/** The three held notes of a glide there and back. */
const GLIDE_STEPS = ['Départ', 'Sommet', 'Arrivée'];
/** Breaks listed in the results; more would not help the singer. */
const MAX_BREAKS_SHOWN = 3;

/** Vocalise: the app plays a pattern, then the singer echoes it in time. */
export class VocaliseController implements ExerciseController {
  private readonly ctx: AppContext;
  private phase: Phase = 'idle';
  private session: Session | null = null;
  private progress = loadVocaliseProgress();
  /** Tile shown in the progress details; follows the root until a tile is clicked. */
  private selected: number | null = null;
  /** Pitch heard in the current frame, which the target of a glide follows. */
  private sung: number | null = null;

  constructor(ctx: AppContext) {
    this.ctx = ctx;
    const { settings } = ctx;
    ui.pattern.replaceChildren(...PATTERNS.map((p) => new Option(p.label, p.id)));
    ui.tempo.replaceChildren(
      ...TEMPOS.map((t) => new Option(`${t.label} (${formatNumber(t.seconds)} s par note)`, String(t.seconds))),
    );
    ui.pattern.addEventListener('change', () => {
      settings.patternId = ui.pattern.value;
      this.setRoot(settings.vocaliseRoot);
    });
    ui.tempo.addEventListener('change', () => {
      ctx.stopReference();
      settings.noteDuration = Number(ui.tempo.value);
      ctx.saveSettings();
      ctx.render();
    });
    ui.rootDown.addEventListener('click', () => this.setRoot(settings.vocaliseRoot - 1));
    ui.rootUp.addEventListener('click', () => this.setRoot(settings.vocaliseRoot + 1));
    ui.vocaliseRetry.addEventListener('click', () => void this.start());
    ui.vocaliseNext.addEventListener('click', () => {
      this.setRoot(this.nextRootUp());
      void this.start();
    });
  }

  get busy(): boolean {
    return this.phase === 'listen' || this.phase === 'countdown' || this.phase === 'singing';
  }

  get muted(): boolean {
    return this.phase === 'listen' || this.phase === 'countdown';
  }

  /** The glide being sung, if any. */
  private get glide(): GlideRun | null {
    const run = this.phase === 'singing' ? this.session?.run : null;
    return run instanceof GlideRun ? run : null;
  }

  follow(freq: number | null): void {
    this.sung = freq === null ? null : freqToMidi(freq);
  }

  cents(freq: number): number | null {
    const { glide } = this;
    return glide && (glide.fold(freqToMidi(freq)) - this.target()) * 100;
  }

  target(): number {
    if (this.glide) return this.glide.targetFor(this.sung);
    const s = this.session;
    if (s && (this.phase === 'singing' || this.phase === 'done')) {
      return s.notes[s.run.currentIndex ?? s.notes.length - 1];
    }
    return this.ctx.settings.vocaliseRoot;
  }

  canPlayReference(): boolean {
    return !this.busy && this.roots() !== null;
  }

  reference(audio: AudioContext): Playback {
    const { vocaliseRoot, noteDuration } = this.ctx.settings;
    return this.playPattern(audio, this.notes(vocaliseRoot), noteDuration, audio.currentTime);
  }

  /** Plays the pattern, counts the singer in, then listens to them sing it. */
  async start(): Promise<void> {
    if (!this.roots()) return;
    const audio = await this.ctx.prepareRun();
    if (!audio) return;
    this.session?.playback.stop();

    const notes = this.notes(this.ctx.settings.vocaliseRoot);
    const d = this.ctx.settings.noteDuration;
    const audioStart = audio.currentTime + 0.15;
    const toPerf = performance.now() / 1000 - audio.currentTime; // audio clock → performance clock
    const heard = this.targets(notes, d, audioStart + toPerf);
    const countdownAudio = heard.at(-1)!.end - toPerf + 0.5 * d;
    const singAudio = countdownAudio + COUNT_IN_BEATS * d;

    const melody = this.playPattern(audio, notes, d, audioStart);
    const ticks = playTicks(
      audio,
      Array.from({ length: COUNT_IN_BEATS }, (_, i) => countdownAudio + i * d),
    );
    const { tolerance } = this.ctx.settings;

    this.session = {
      notes,
      noteDuration: d,
      countdownStart: countdownAudio + toPerf,
      singStart: singAudio + toPerf,
      targets: [...heard, ...this.targets(notes, d, singAudio + toPerf)],
      run: this.pattern().glide ? new GlideRun(notes, d, tolerance) : new VocaliseRun(notes, d, tolerance),
      playback: together([melody, ticks]),
    };
    this.ctx.graph.clear();
    this.setPhase('listen');
  }

  stop(): void {
    const s = this.session;
    if (s && this.busy) {
      s.playback.stop();
      if (this.phase === 'singing' && s.run.voicedTime >= MIN_VOICED_SECONDS_TO_RECORD) this.record(s, true);
    }
    this.session = null;
    this.phase = 'idle';
  }

  reset(): void {
    this.session?.playback.stop();
    this.session = null;
    this.phase = 'idle';
    this.selected = null;
  }

  onFrame(frame: Frame): void {
    const s = this.session;
    if (!s) return;
    if (this.phase === 'listen' && frame.t >= s.countdownStart) this.setPhase('countdown');
    if (this.phase === 'countdown' && frame.t >= s.singStart) this.setPhase('singing');
    if (this.phase !== 'singing') return;

    s.run.update(frame.t - s.singStart, frame.dt, frame.freq ? freqToMidi(frame.freq) : null);
    if (s.run.finished) {
      this.record(s, false);
      this.setPhase('done');
    }
  }

  graphSetup(): GraphSetup | null {
    if (!this.session || this.phase === 'idle') return null;
    return { view: { windowSeconds: 8, lookAhead: 3 }, targets: this.session.targets };
  }

  onVoiceChange(): void {
    this.ctx.settings.vocaliseRoot = clampRoot(this.ctx.settings, this.ctx.range().low);
    this.selected = null;
  }

  selectTile(midi: number): void {
    this.selected = midi;
    this.ctx.render();
  }

  practiseSelected(): void {
    if (this.selected === null) return;
    this.setRoot(this.selected);
    void this.ctx.playReference();
  }

  /** Changes the starting note, keeping the whole pattern in range. */
  private setRoot(root: number): void {
    this.ctx.stopReference();
    this.ctx.settings.vocaliseRoot = clampRoot(this.ctx.settings, root);
    this.selected = null;
    this.ctx.saveSettings();
    if (this.phase === 'done') this.setPhase('idle');
    else this.ctx.render();
  }

  /** Next starting note, a semitone up; after the top, back to the lowest. */
  private nextRootUp(): number {
    const roots = this.roots();
    const root = this.ctx.settings.vocaliseRoot;
    if (!roots) return root;
    return root >= roots.high ? roots.low : root + 1;
  }

  private pattern() {
    return patternById(this.ctx.settings.patternId);
  }

  private roots(): Range | null {
    return rootRange(this.ctx.range(), this.pattern());
  }

  private notes(root: number): number[] {
    return patternNotes(this.pattern(), root);
  }

  /** What to sing from `start` on, as drawn by the graph: separate steps or a glide. */
  private targets(notes: number[], d: number, start: number): TargetNote[] {
    if (this.pattern().glide) return glideSegments(notes, d, start);
    return notes.map((midi, i) => ({ start: start + i * d, end: start + (i + 1) * d, midi }));
  }

  private playPattern(audio: AudioContext, notes: number[], d: number, startAt: number): Playback {
    if (!this.pattern().glide) return playSequence(audio, notes.map(midiToFreq), d, startAt);
    return playGlide(
      audio,
      glideSegments(notes, d, startAt).map(({ start, end, midi, toMidi }) => ({
        start,
        end,
        fromFreq: midiToFreq(midi),
        toFreq: midiToFreq(toMidi ?? midi),
      })),
    );
  }

  private record(s: Session, abandoned: boolean): void {
    const attempt = attemptFromRun(s.run, this.ctx.settings.patternId, this.ctx.settings.vocaliseRoot, abandoned);
    this.progress = addVocaliseAttempt(this.progress, attempt);
    saveVocaliseProgress(this.progress);
  }

  private setPhase(next: Phase): void {
    this.phase = next;
    this.ctx.render();
  }

  // ---------- Rendering ----------

  render(busy: boolean): void {
    this.renderSettings(busy);
    this.renderResult();
    this.renderProgress(busy);
    if (this.phase === 'listen') setHint('🔊 Écoute bien le motif…');
  }

  renderLive(frame: Frame): void {
    const s = this.session;
    if (!s) return;
    if (this.phase === 'countdown') {
      setHint(`À toi dans ${Math.max(1, Math.ceil((s.singStart - frame.t) / s.noteDuration))}…`);
    }
    if (this.phase !== 'singing') return;
    if (s.run instanceof GlideRun) {
      this.renderLiveGlide(s.run, frame);
      return;
    }

    const i = s.run.currentIndex;
    if (i !== null) {
      const label = `Note ${i + 1}/${s.notes.length} : ${noteLabel(s.notes[i])}`;
      if (frame.cents === null) {
        setHint(`${label}, chante !`);
      } else {
        const [direction, tone] = directionHint(frame.cents, this.ctx.settings.tolerance);
        setHint(`${label} · ${direction}`, tone);
      }
    }
    setProgress(s.run.progress, `Note ${Math.min(s.notes.length, (i ?? s.notes.length - 1) + 1)}/${s.notes.length}`);
  }

  private renderLiveGlide(run: GlideRun, frame: Frame): void {
    const i = run.currentIndex ?? run.notes.length - 1;
    const note = noteLabel(run.notes[i]);
    const rising = run.sliding && run.notes[i] > run.notes[i - 1];
    if (run.sliding) {
      // The distance to a moving target would only distract.
      ui.cents.textContent = '';
      setHint(rising ? `↗ Glisse jusqu’à ${note}, sans couper le son` : `↘ Redescends en glissant jusqu’à ${note}`);
    } else if (frame.cents === null) {
      setHint(`${GLIDE_STEPS[i]} : ${note}, chante !`);
    } else {
      const [direction, tone] = directionHint(frame.cents, this.ctx.settings.tolerance);
      setHint(`${GLIDE_STEPS[i]} : ${note} · ${direction}`, tone);
    }
    setProgress(run.progress, run.sliding ? (rising ? 'Montée' : 'Descente') : GLIDE_STEPS[i]);
  }

  private renderSettings(busy: boolean): void {
    const { settings } = this.ctx;
    const roots = this.roots();
    ui.pattern.value = settings.patternId;
    ui.tempo.value = String(settings.noteDuration);
    ui.pattern.disabled = busy;
    ui.tempo.disabled = busy;
    ui.rootDown.disabled = busy || !roots || settings.vocaliseRoot <= roots.low;
    ui.rootUp.disabled = busy || !roots || settings.vocaliseRoot >= roots.high;
    if (!roots) ui.start.disabled = true;

    if (!busy && this.phase !== 'done') {
      setProgress(0, this.pattern().glide ? 'D’un seul souffle' : `${this.pattern().intervals.length} notes`);
    }
    if (!roots) {
      ui.rootName.textContent = '–';
      ui.patternNotes.textContent = 'Ta tessiture est trop étroite pour ce motif.';
      return;
    }

    ui.rootName.textContent = noteLabel(settings.vocaliseRoot);
    const notes = this.notes(settings.vocaliseRoot);
    ui.patternNotes.textContent = this.pattern().glide
      ? notes.map((n, i) => (i === 0 ? '' : n > notes[i - 1] ? ' ↗ ' : ' ↘ ') + noteLabel(n)).join('')
      : notes.map(noteLabel).join(' – ');
    ui.vocaliseNext.textContent =
      settings.vocaliseRoot >= roots.high
        ? `Recommencer depuis ${noteLabel(roots.low)}`
        : `Motif suivant (départ ${noteLabel(settings.vocaliseRoot + 1)})`;
  }

  private renderResult(): void {
    ui.vocaliseResult.hidden = this.phase !== 'done';
    const s = this.session;
    if (this.phase !== 'done' || !s) return;
    const results = s.run.results;
    const reached = results.filter((r) => r.reached).length;
    const plural = reached > 1 ? 's' : '';
    setProgress(1, `${reached} / ${results.length} notes`);

    if (s.run instanceof GlideRun) {
      this.renderGlideResult(s.run, reached);
      return;
    }
    if (s.run.success) setHint('🎉 Motif réussi, toutes les notes étaient justes !', 'good');
    else setHint(`${reached} note${plural} juste${plural} sur ${results.length}.`, 'off');
    ui.vocaliseResultTitle.textContent = s.run.success
      ? 'Bravo ! Tu peux passer au motif suivant.'
      : 'Réécoute le motif et recommence : repère les notes en orange.';
    ui.vocaliseNotes.replaceChildren(...results.map((r) => noteChip(r)));
  }

  private renderGlideResult(run: GlideRun, reached: number): void {
    const { results, breaks } = run;
    if (run.success) {
      setHint('🎉 Glissando réussi, d’un seul trait !', 'good');
      ui.vocaliseResultTitle.textContent = 'Bravo ! Tu peux passer au motif suivant.';
    } else if (reached === results.length) {
      setHint('Les notes sont justes, mais la voix a cassé en route.', 'off');
      ui.vocaliseResultTitle.textContent = 'Recommence sur « ou », plus doucement et sans pousser dans l’aigu.';
    } else {
      const plural = reached > 1 ? 's' : '';
      setHint(`${reached} note${plural} juste${plural} sur ${results.length}.`, 'off');
      ui.vocaliseResultTitle.textContent = 'Réécoute le glissando et recommence : repère les étapes en orange.';
    }

    const chips = results.map((r, i) => noteChip(r, `${GLIDE_STEPS[i]} `));
    if (breaks.length > 0) chips.push(...breaks.slice(0, MAX_BREAKS_SHOWN).map(breakChip));
    // Only praise a smooth glide when the whole of it was heard.
    else if (results.every((r) => r.meanCents !== null)) chips.push(chip('Son continu ✓', true));
    ui.vocaliseNotes.replaceChildren(...chips);
  }

  private renderProgress(busy: boolean): void {
    const pattern = this.pattern();
    const roots = this.roots();
    ui.progressSubtitle.textContent = `${pattern.label} : chaque note de départ possible.`;
    if (!roots) {
      ui.noteMap.replaceChildren();
      ui.noteDetails.replaceChildren();
      ui.practiseNote.hidden = true;
      return;
    }
    if (this.selected !== null && (this.selected < roots.low || this.selected > roots.high)) this.selected = null;
    const root = this.ctx.settings.vocaliseRoot;
    const shown = this.selected ?? root;

    const tiles = [];
    for (let r = roots.low; r <= roots.high; r++) {
      tiles.push({ midi: r, level: vocaliseStats(this.progress, pattern.id, r).level });
    }
    renderNoteMap(ui.noteMap, tiles, root, shown);
    renderVocaliseDetails(ui.noteDetails, vocaliseStats(this.progress, pattern.id, shown), this.notes(shown));

    ui.practiseNote.textContent = 'Partir de cette note';
    ui.practiseNote.hidden = shown === root;
    ui.practiseNote.disabled = busy;
  }
}

function chip(text: string, good: boolean): HTMLLIElement {
  const li = document.createElement('li');
  li.className = `note-chip ${good ? 'good' : 'off'}`;
  li.textContent = text;
  return li;
}

function breakChip({ kind, midi, rising }: GlideBreak): HTMLLIElement {
  const what = kind === 'gap' ? 'Son coupé' : 'Cassure';
  return chip(`${what} vers ${noteLabel(midi)}, en ${rising ? 'montant' : 'descendant'}`, false);
}

function noteChip(result: NoteResult, prefix = ''): HTMLLIElement {
  let detail = '✓';
  if (!result.reached) {
    detail = result.meanCents === null ? 'pas entendue' : result.meanCents > 0 ? '↑ trop haut' : '↓ trop bas';
  }
  return chip(`${prefix}${noteLabel(result.midi)} ${detail}`, result.reached);
}
