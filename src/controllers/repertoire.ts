import { midiToFreq } from '../music';
import { noteLabel } from '../progressView';
import {
  LISTEN_BEAT_SECONDS,
  StepRun,
  clampOffset,
  describeShift,
  songNotes,
  transpose,
  type Transposition,
} from '../repertoire';
import { SONGS, songById } from '../songs';
import { playMelody, playNote, type Playback } from '../tone';
import { directionHint, setHint, setProgress, ui } from '../ui';
import type { AppContext, ExerciseController, Frame, GraphSetup } from './types';

/** Hear the first note, sing the song note by note, done. */
type Phase = 'idle' | 'reference' | 'singing' | 'done';

/** Repertoire: sing a song step by step, the run waiting on each note until it is right. */
export class RepertoireController implements ExerciseController {
  private readonly ctx: AppContext;
  private phase: Phase = 'idle';
  private run: StepRun | null = null;
  /** The whole song being played to the singer, if any. */
  private listening: (Playback & { done: () => void }) | null = null;
  /** Note highlighted in the lyrics, to redraw them only when it changes. */
  private shownIndex = -1;

  constructor(ctx: AppContext) {
    this.ctx = ctx;
    const { settings } = ctx;
    ui.song.replaceChildren(...SONGS.map((s) => new Option(s.title, s.id)));
    ui.song.addEventListener('change', () => {
      settings.songId = ui.song.value;
      settings.songOffset = 0;
      this.changed();
    });
    ui.songDown.addEventListener('click', () => this.setOffset(settings.songOffset - 1));
    ui.songUp.addEventListener('click', () => this.setOffset(settings.songOffset + 1));
    ui.songRetry.addEventListener('click', () => void this.start());
  }

  get busy(): boolean {
    return this.phase === 'reference' || this.phase === 'singing';
  }

  get muted(): boolean {
    return false;
  }

  target(): number {
    const notes = this.transposition().notes;
    return (this.run?.current ?? notes[0]).midi;
  }

  canPlayReference(): boolean {
    return this.phase !== 'reference';
  }

  referenceLabel(): string {
    return this.phase === 'singing' ? '🔊 Réentendre la note' : '🔊 Écouter la chanson';
  }

  /** While singing, the note to sing; otherwise the whole song. */
  async reference(audio: AudioContext): Promise<void> {
    if (this.busy) {
      await playNote(audio, midiToFreq(this.target()), 1.2);
      return;
    }
    const notes = this.transposition().notes;
    const melody = playMelody(
      audio,
      notes.map((n) => ({ freq: midiToFreq(n.midi), seconds: n.beats * LISTEN_BEAT_SECONDS })),
    );
    const seconds = notes.reduce((sum, n) => sum + n.beats * LISTEN_BEAT_SECONDS, 0);
    // Resolves at the end of the song, or as soon as it is cut short.
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, seconds * 1000 + 100);
      this.listening = { stop: () => melody.stop(), done: () => (clearTimeout(timer), resolve()) };
    });
    this.listening = null;
  }

  private stopListening(): void {
    this.listening?.stop();
    this.listening?.done();
    this.listening = null;
  }

  /** Plays the first note, then waits for the singer note by note. */
  async start(): Promise<void> {
    this.stopListening();
    if (!(await this.ctx.ensureAudio(true))) return;
    // Let the cut-short song release the "reference playing" flag first.
    await new Promise((resolve) => setTimeout(resolve));
    this.run = null;
    this.ctx.graph.clear();
    this.setPhase('reference');
    await this.ctx.playReference();
    if (this.phase !== 'reference') return;
    this.run = new StepRun(this.transposition().notes, this.ctx.settings.tolerance, performance.now() / 1000);
    this.setPhase('singing');
  }

  stop(): void {
    this.reset();
  }

  reset(): void {
    this.stopListening();
    this.run = null;
    this.phase = 'idle';
  }

  onFrame(frame: Frame): void {
    const run = this.run;
    if (this.phase !== 'singing' || !run || this.ctx.referencePlaying) return;
    run.update(frame.t, frame.dt, frame.cents);
    if (run.finished) this.setPhase('done');
    else this.ctx.graph.setTargets(run.targets(frame.t));
  }

  graphSetup(): GraphSetup {
    const now = performance.now() / 1000;
    const run = this.run ?? new StepRun(this.transposition().notes, 0, now);
    return { view: { windowSeconds: 8, lookAhead: 5 }, targets: run.targets(now) };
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

  private setOffset(offset: number): void {
    const notes = songNotes(songById(this.ctx.settings.songId));
    this.ctx.settings.songOffset = clampOffset(notes, this.ctx.range(), offset);
    this.changed();
  }

  private changed(): void {
    this.ctx.saveSettings();
    if (this.phase === 'done') this.setPhase('idle');
    else this.ctx.render();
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
    ui.song.disabled = busy;
    ui.songDown.disabled = busy || clampOffset(notes, this.ctx.range(), offset - 1) === offset;
    ui.songUp.disabled = busy || clampOffset(notes, this.ctx.range(), offset + 1) === offset;
    ui.songKey.textContent = describeShift(t.shift);
    ui.songNotes.textContent = `De ${noteLabel(t.low)} à ${noteLabel(t.high)}`;
    ui.songWarning.hidden = t.fits;
    ui.songSource.textContent = song.source;

    ui.songResult.hidden = this.phase !== 'done';
    this.shownIndex = -1;
    if (this.phase === 'done') {
      setHint('🎉 Chanson terminée, bravo !', 'good');
      setProgress(1, `${t.notes.length} / ${t.notes.length} notes`);
      this.renderLyrics(t, t.notes.length);
    } else if (this.phase === 'reference') {
      setHint('🔊 Écoute la première note…');
      this.renderLyrics(t, 0);
    } else if (!busy) {
      setProgress(0, `${t.notes.length} notes`);
      this.renderLyrics(t, 0);
    }
  }

  renderLive(frame: Frame): void {
    const run = this.run;
    if (this.phase !== 'singing' || !run?.current || this.ctx.referencePlaying) return;
    const label = `« ${run.current.lyric.replace(/-$/, '')} » sur ${noteLabel(run.current.midi)}`;
    if (frame.cents === null) setHint(`${label} : chante !`);
    else {
      const [direction, tone] = directionHint(frame.cents, this.ctx.settings.tolerance);
      setHint(`${label} · ${direction}`, tone);
    }
    setProgress(run.index / run.notes.length, `Note ${run.index + 1} / ${run.notes.length}`);
    if (run.index !== this.shownIndex) this.renderLyrics(this.transposition(), run.index);
  }

  /** Shows the line of lyrics holding note `index`, sung syllables dimmed and the current one highlighted. */
  private renderLyrics(t: Transposition, index: number): void {
    this.shownIndex = index;
    const line = t.notes[Math.min(index, t.notes.length - 1)].line;
    const syllables = t.notes.flatMap((note, i) => {
      if (note.line !== line) return [];
      const span = document.createElement('span');
      span.className = i < index ? 'sung' : i === index ? 'current' : '';
      span.textContent = note.lyric;
      // A syllable ending with "-" is joined to the next one: "lu-ne".
      return note.lyric.endsWith('-') ? [span] : [span, ' '];
    });
    ui.songLyrics.replaceChildren(...syllables);
  }
}
