import { freqToMidi, midiToFreq } from '../music';
import { noteLabel } from '../progressView';
import {
  LISTEN_BEAT_SECONDS,
  SONG_TEMPOS,
  StepRun,
  TimedRun,
  clampOffset,
  describeShift,
  songNotes,
  syllableAt,
  syllables,
  transpose,
  type SongMode,
  type StepNote,
  type Transposition,
} from '../repertoire';
import { SONGS, songById } from '../songs';
import { playMelody, playNote, playTicks, type Playback } from '../tone';
import { directionHint, setHint, setProgress, ui } from '../ui';
import type { AppContext, ExerciseController, Frame, GraphSetup } from './types';

/**
 * Step by step: hear the first note ("reference"), then sing note by note.
 * In rhythm: hear the first note and a count-in ("intro"), then sing in time.
 */
type Phase = 'idle' | 'reference' | 'intro' | 'singing' | 'done';

/** Beats counted in before singing in rhythm. */
const COUNT_IN_BEATS = 4;
/** Length of the first note played before the count-in, in seconds. */
const INTRO_NOTE_SECONDS = 1.2;

/** The rhythm-mode run being prepared or sung, timed on the `performance.now()` clock. */
interface Timed {
  run: TimedRun;
  countdownStart: number;
  playback: Playback;
}

/** Repertoire: sing a song, step by step (the run waits on each note) or in rhythm. */
export class RepertoireController implements ExerciseController {
  private readonly ctx: AppContext;
  private phase: Phase = 'idle';
  private step: StepRun | null = null;
  private timed: Timed | null = null;
  /** The whole song being played to the singer, if any. */
  private listening: (Playback & { done: () => void }) | null = null;
  /** Note highlighted in the lyrics, to redraw them only when it changes. */
  private shownIndex = -1;

  constructor(ctx: AppContext) {
    this.ctx = ctx;
    const { settings } = ctx;
    ui.song.replaceChildren(...SONGS.map((s) => new Option(s.title, s.id)));
    ui.songTempo.replaceChildren(...SONG_TEMPOS.map((t) => new Option(`${t.label} (${t.bpm} bpm)`, String(t.bpm))));
    ui.song.addEventListener('change', () => {
      settings.songId = ui.song.value;
      settings.songOffset = 0;
      this.changed();
    });
    ui.songMode.addEventListener('change', () => {
      settings.songMode = ui.songMode.value as SongMode;
      this.changed();
    });
    ui.songTempo.addEventListener('change', () => {
      settings.songTempo = Number(ui.songTempo.value);
      this.changed();
    });
    ui.songGuide.addEventListener('change', () => {
      settings.songGuide = ui.songGuide.checked;
      this.changed();
    });
    ui.songDown.addEventListener('click', () => this.setOffset(settings.songOffset - 1));
    ui.songUp.addEventListener('click', () => this.setOffset(settings.songOffset + 1));
    ui.songRetry.addEventListener('click', () => void this.start());
  }

  get busy(): boolean {
    return this.phase === 'reference' || this.phase === 'intro' || this.phase === 'singing';
  }

  get muted(): boolean {
    return this.phase === 'intro';
  }

  private get rhythm(): boolean {
    return this.ctx.settings.songMode === 'rhythm';
  }

  private get run(): StepRun | TimedRun | null {
    return this.step ?? this.timed?.run ?? null;
  }

  target(): number {
    const run = this.run;
    const notes = run?.notes ?? this.transposition().notes;
    return (run?.current ?? notes[run ? notes.length - 1 : 0]).midi;
  }

  canPlayReference(): boolean {
    // In rhythm, the song does not wait while a note is replayed.
    return !this.busy || (this.phase === 'singing' && !this.rhythm);
  }

  canStopReference(): boolean {
    return this.listening !== null;
  }

  stopReference(): void {
    this.listening?.stop();
    this.listening?.done();
    this.listening = null;
  }

  referenceLabel(): string {
    if (this.listening) return '⏹ Arrêter l’écoute';
    return this.phase === 'singing' && !this.rhythm ? '🔊 Réentendre la note' : '🔊 Écouter la chanson';
  }

  /** While singing step by step, the note to sing; otherwise the whole song. */
  async reference(audio: AudioContext): Promise<void> {
    if (this.busy) {
      await playNote(audio, midiToFreq(this.target()), 1.2);
      return;
    }
    const notes = this.transposition().notes;
    const beat = this.rhythm ? 60 / this.ctx.settings.songTempo : LISTEN_BEAT_SECONDS;
    const melody = playMelody(audio, this.melody(notes, beat));
    const seconds = notes.reduce((sum, n) => sum + n.beats * beat, 0);
    // Resolves at the end of the song, or as soon as it is cut short.
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, seconds * 1000 + 100);
      this.listening = { stop: () => melody.stop(), done: () => (clearTimeout(timer), resolve()) };
      this.ctx.render(); // The listen button becomes a stop button.
    });
    this.listening = null;
  }

  async start(): Promise<void> {
    this.stopAll();
    const audio = await this.ctx.ensureAudio(true);
    if (!audio) return;
    // Let the cut-short song release the "reference playing" flag first.
    await new Promise((resolve) => setTimeout(resolve));
    this.ctx.graph.clear();
    if (this.rhythm) this.startTimed(audio);
    else await this.startStep();
  }

  /** Plays the first note, then waits for the singer note by note. */
  private async startStep(): Promise<void> {
    this.setPhase('reference');
    await this.ctx.playReference();
    if (this.phase !== 'reference') return;
    this.step = new StepRun(this.transposition().notes, this.ctx.settings.tolerance, performance.now() / 1000);
    this.setPhase('singing');
  }

  /** Plays the first note and a count-in, then the song goes on at its tempo. */
  private startTimed(audio: AudioContext): void {
    const { settings } = this.ctx;
    const notes = this.transposition().notes;
    const beat = 60 / settings.songTempo;
    const toPerf = performance.now() / 1000 - audio.currentTime; // audio clock → performance clock
    const noteAt = audio.currentTime + 0.15;
    const countAt = noteAt + INTRO_NOTE_SECONDS + 0.4;
    const singAt = countAt + COUNT_IN_BEATS * beat;

    const playbacks = [
      playMelody(audio, [{ freq: midiToFreq(notes[0].midi), seconds: INTRO_NOTE_SECONDS }], noteAt),
      playTicks(
        audio,
        Array.from({ length: COUNT_IN_BEATS }, (_, i) => countAt + i * beat),
      ),
    ];
    if (settings.songGuide) playbacks.push(playMelody(audio, this.melody(notes, beat), singAt));

    this.timed = {
      run: new TimedRun(notes, beat, settings.tolerance, singAt + toPerf),
      countdownStart: countAt + toPerf,
      playback: { stop: () => playbacks.forEach((p) => p.stop()) },
    };
    this.setPhase('intro');
  }

  stop(): void {
    this.stopAll();
  }

  reset(): void {
    this.stopAll();
  }

  private stopAll(): void {
    this.stopReference();
    this.timed?.playback.stop();
    this.timed = null;
    this.step = null;
    this.phase = 'idle';
  }

  onFrame(frame: Frame): void {
    if (this.timed) {
      const { run } = this.timed;
      if (this.phase === 'intro' && frame.t >= run.starts[0]) this.setPhase('singing');
      if (this.phase !== 'singing') return;
      run.update(frame.t, frame.dt, frame.freq ? freqToMidi(frame.freq) : null);
      if (run.finished) this.setPhase('done');
      return;
    }
    const step = this.step;
    if (this.phase !== 'singing' || !step || this.ctx.referencePlaying) return;
    step.update(frame.t, frame.dt, frame.cents);
    if (step.finished) this.setPhase('done');
    else this.ctx.graph.setTargets(step.targets(frame.t));
  }

  graphSetup(): GraphSetup {
    const view = { windowSeconds: 8, lookAhead: 5 };
    if (this.timed) return { view, targets: this.timed.run.targets() };
    const now = performance.now() / 1000;
    const step = this.step ?? new StepRun(this.transposition().notes, 0, now);
    return { view, targets: step.targets(now) };
  }

  onVoiceChange(): void {
    this.ctx.settings.songOffset = 0;
  }

  selectTile(): void {}

  practiseSelected(): void {}

  private transposition(): Transposition {
    const { settings } = this.ctx;
    return transpose(songNotes(songById(settings.songId)), this.ctx.range(), settings.songOffset);
  }

  private melody(notes: StepNote[], beat: number): { freq: number; seconds: number }[] {
    return notes.map((n) => ({ freq: midiToFreq(n.midi), seconds: n.beats * beat }));
  }

  private setOffset(offset: number): void {
    const notes = songNotes(songById(this.ctx.settings.songId));
    this.ctx.settings.songOffset = clampOffset(notes, this.ctx.range(), offset);
    this.changed();
  }

  private changed(): void {
    this.ctx.saveSettings();
    if (this.phase === 'done') this.stopAll();
    this.ctx.render();
  }

  private setPhase(next: Phase): void {
    this.phase = next;
    this.ctx.render();
  }

  // ---------- Rendering ----------

  render(busy: boolean): void {
    const { settings } = this.ctx;
    const song = songById(settings.songId);
    const t = this.transposition();
    const notes = songNotes(song);
    const offset = clampOffset(notes, this.ctx.range(), settings.songOffset);

    ui.song.value = song.id;
    ui.songMode.value = settings.songMode;
    ui.songTempo.value = String(settings.songTempo);
    ui.songGuide.checked = settings.songGuide;
    ui.songTempoField.hidden = !this.rhythm;
    ui.songGuideField.hidden = !this.rhythm;
    for (const el of [ui.song, ui.songMode, ui.songTempo, ui.songGuide]) el.disabled = busy;
    ui.songDown.disabled = busy || clampOffset(notes, this.ctx.range(), offset - 1) === offset;
    ui.songUp.disabled = busy || clampOffset(notes, this.ctx.range(), offset + 1) === offset;
    ui.songKey.textContent = describeShift(t.shift);
    ui.songNotes.textContent = `De ${noteLabel(t.low)} à ${noteLabel(t.high)}`;
    ui.songWarning.hidden = t.fits;
    ui.songSource.textContent = song.source;

    this.shownIndex = -1;
    this.renderResult(t);
    if (this.phase === 'reference' || this.phase === 'intro') {
      setHint('🔊 Écoute la première note…');
      this.renderLyrics(t, 0);
    } else if (!busy && this.phase !== 'done') {
      setProgress(0, `${t.notes.length} notes`);
      this.renderLyrics(t, 0);
    }
  }

  renderLive(frame: Frame): void {
    if (this.phase === 'intro' && this.timed && frame.t >= this.timed.countdownStart) {
      const { run } = this.timed;
      setHint(`À toi dans ${Math.max(1, Math.ceil((run.starts[0] - frame.t) / run.beatSeconds))}…`);
    }
    const run = this.run;
    if (this.phase !== 'singing' || !run?.current || this.ctx.referencePlaying) return;
    const text = syllableAt(run.notes, run.index)?.text ?? '';
    const label = `« ${text.replace(/-$/, '')} » sur ${noteLabel(run.current.midi)}`;
    if (frame.cents === null) setHint(`${label} : chante !`);
    else {
      const [direction, tone] = directionHint(frame.cents, this.ctx.settings.tolerance);
      setHint(`${label} · ${direction}`, tone);
    }
    const share = run instanceof TimedRun ? run.progress : run.index / run.notes.length;
    setProgress(share, `Note ${run.index + 1} / ${run.notes.length}`);
    if (run.index !== this.shownIndex) this.renderLyrics(this.transposition(), run.index);
  }

  private renderResult(t: Transposition): void {
    const done = this.phase === 'done';
    ui.songResult.hidden = !done;
    if (!done) return;
    const count = t.notes.length;
    this.renderLyrics(t, count);

    const timed = this.timed;
    ui.songScore.hidden = !timed;
    if (!timed) {
      setHint('🎉 Chanson terminée, bravo !', 'good');
      setProgress(1, `${count} / ${count} notes`);
      ui.songResultTitle.textContent = 'Tu as chanté toute la chanson, note après note !';
      return;
    }

    const results = timed.run.results;
    const reached = results.filter((r) => r.reached).length;
    const plural = reached > 1 ? 's' : '';
    if (reached === count) setHint('🎉 Toutes les notes étaient justes, en rythme !', 'good');
    else setHint(`${reached} note${plural} juste${plural} sur ${count}.`, reached >= count * 0.8 ? 'good' : 'off');
    setProgress(1, `${reached} / ${count} notes justes`);
    ui.songResultTitle.textContent =
      reached === count
        ? 'Bravo ! Essaie un tempo plus rapide.'
        : 'Les syllabes en orange sont à retravailler : essaie-les en pas à pas ou à un tempo plus lent.';
    ui.songScore.replaceChildren(
      ...Array.from({ length: t.notes[count - 1].line + 1 }, (_, line) => {
        const p = document.createElement('p');
        p.append(
          ...this.syllables(t, line, (first, last) => {
            const missed = results.slice(first, last + 1).find((r) => !r.reached);
            if (!missed) return { className: 'good', title: 'Juste' };
            const title =
              missed.meanCents === null ? 'Pas entendue' : missed.meanCents > 0 ? 'Trop haut' : 'Trop bas';
            return { className: 'off', title };
          }),
        );
        return p;
      }),
    );
  }

  /** Shows the line of lyrics holding note `index`, sung syllables dimmed and the current one highlighted. */
  private renderLyrics(t: Transposition, index: number): void {
    this.shownIndex = index;
    const line = t.notes[Math.min(index, t.notes.length - 1)].line;
    ui.songLyrics.replaceChildren(
      ...this.syllables(t, line, (first, last) => ({
        className: last < index ? 'sung' : first <= index ? 'current' : '',
      })),
    );
  }

  /** One span per syllable of a line, with spaces between words. */
  private syllables(
    t: Transposition,
    line: number,
    style: (first: number, last: number) => { className: string; title?: string },
  ): (HTMLSpanElement | string)[] {
    return syllables(t.notes).flatMap(({ text, first, last }) => {
      if (t.notes[first].line !== line) return [];
      const span = document.createElement('span');
      const { className, title } = style(first, last);
      span.className = className;
      if (title) span.title = `${noteLabel(t.notes[first].midi)} : ${title}`;
      span.textContent = text;
      // A syllable ending with "-" is joined to the next one: "lu-ne".
      return text.endsWith('-') ? [span] : [span, ' '];
    });
  }
}
