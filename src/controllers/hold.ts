import { HoldExercise } from '../exercise';
import { midiToFreq, noteName } from '../music';
import { addAttempt, attemptFromExercise, loadProgress, noteStats, saveProgress, type Outcome } from '../progress';
import { renderNoteDetails, renderNoteMap } from '../progressView';
import { playNote, type Playback } from '../tone';
import { directionHint, formatNumber, setHint, setProgress, ui } from '../ui';
import { clampToRange, randomNote } from '../voices';
import { MIN_VOICED_SECONDS_TO_RECORD, type AppContext, type ExerciseController, type Frame } from './types';

type Phase = 'idle' | 'reference' | 'singing' | 'done';

/** "Hold a note": play a note, then hold it in tune for a few seconds. */
export class HoldController implements ExerciseController {
  private readonly ctx: AppContext;
  private phase: Phase = 'idle';
  private exercise: HoldExercise | null = null;
  private progress = loadProgress();
  /** Tile shown in the progress details; follows the target until a tile is clicked. */
  private selected: number | null = null;

  constructor(ctx: AppContext) {
    this.ctx = ctx;
    const { settings } = ctx;
    ui.noteDown.addEventListener('click', () => this.setTarget(settings.targetMidi - 1));
    ui.noteUp.addEventListener('click', () => this.setTarget(settings.targetMidi + 1));
    ui.goal.addEventListener('change', () => {
      settings.goal = Number(ui.goal.value);
      ctx.saveSettings();
      ctx.render();
    });
    ui.otherNote.addEventListener('click', () => {
      this.setTarget(randomNote(ctx.range(), settings.targetMidi));
      void ctx.playReference();
    });
    ui.retry.addEventListener('click', () => void this.start());
    ui.next.addEventListener('click', () => {
      this.setTarget(this.nextNoteUp());
      void this.start();
    });
  }

  get busy(): boolean {
    return this.phase === 'reference' || this.phase === 'singing';
  }

  get muted(): boolean {
    return false;
  }

  target(): number {
    return this.ctx.settings.targetMidi;
  }

  canPlayReference(): boolean {
    return true;
  }

  reference(audio: AudioContext): Playback {
    return playNote(audio, midiToFreq(this.target()));
  }

  async start(): Promise<void> {
    if (!(await this.ctx.prepareRun())) return;
    this.exercise = new HoldExercise(this.ctx.settings.tolerance, this.ctx.settings.goal);
    this.ctx.graph.clear();
    this.setPhase('reference');
    if (await this.ctx.playReference()) this.setPhase('singing');
  }

  stop(): void {
    if (this.phase === 'singing' && this.exercise && this.exercise.voicedTime >= MIN_VOICED_SECONDS_TO_RECORD) {
      this.record(this.exercise, 'abandoned');
    }
    this.exercise = null;
    this.phase = 'idle';
  }

  reset(): void {
    this.exercise = null;
    this.phase = 'idle';
    this.selected = null;
  }

  onFrame(frame: Frame): void {
    if (this.phase !== 'singing' || !this.exercise) return;
    this.exercise.update(frame.dt, frame.cents);
    if (this.exercise.done) {
      this.record(this.exercise, 'success');
      this.setPhase('done');
    }
  }

  graphSetup(): null {
    return null;
  }

  onVoiceChange(): void {
    this.setTarget(this.ctx.range().low);
  }

  selectTile(midi: number): void {
    this.selected = midi;
    this.ctx.render();
  }

  practiseSelected(): void {
    if (this.selected === null) return;
    this.setTarget(this.selected);
    void this.ctx.playReference();
  }

  /** Changes the note to sing, always within the selected voice range. */
  setTarget(midi: number): void {
    this.ctx.stopReference();
    this.ctx.settings.targetMidi = clampToRange(this.ctx.range(), midi);
    this.selected = null; // the details follow the new target
    this.ctx.saveSettings();
    this.ctx.render();
  }

  /** Low-to-high progression, one semitone at a time; after the top, back to the lowest. */
  private nextNoteUp(): number {
    const r = this.ctx.range();
    return this.target() >= r.high ? r.low : this.target() + 1;
  }

  private record(ex: HoldExercise, outcome: Outcome): void {
    this.progress = addAttempt(this.progress, attemptFromExercise(ex, this.target(), outcome));
    saveProgress(this.progress);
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
    if (this.phase === 'reference') setHint('🔊 Écoute bien la note…');
  }

  renderLive(frame: Frame): void {
    if (this.phase !== 'singing' || this.ctx.referencePlaying) return;
    if (frame.cents === null) setHint('Chante la note sur « aaa »…');
    else setHint(...directionHint(frame.cents, this.ctx.settings.tolerance));
    if (this.exercise) {
      setProgress(this.exercise.progress, `${formatNumber(this.exercise.inTuneTime)} / ${this.exercise.goalSeconds} s`);
    }
  }

  private renderSettings(busy: boolean): void {
    const { settings } = this.ctx;
    const range = this.ctx.range();
    const target = noteName(settings.targetMidi);
    ui.noteName.textContent = target.solfege;
    ui.noteDetail.textContent = `${target.scientific} · ${formatNumber(midiToFreq(settings.targetMidi))} Hz`;
    ui.goal.value = String(settings.goal);
    ui.goal.disabled = busy;
    ui.otherNote.disabled = busy;
    ui.noteDown.disabled = busy || settings.targetMidi <= range.low;
    ui.noteUp.disabled = busy || settings.targetMidi >= range.high;
    ui.next.textContent =
      settings.targetMidi >= range.high
        ? `Recommencer depuis le ${noteName(range.low).solfege}`
        : `Note suivante (${noteName(settings.targetMidi + 1).solfege})`;

    const goal = this.exercise?.goalSeconds ?? settings.goal;
    const inTuneTime = this.exercise?.inTuneTime ?? 0;
    setProgress(inTuneTime / goal, `${formatNumber(inTuneTime)} / ${goal} s`);
  }

  private renderResult(): void {
    ui.result.hidden = this.phase !== 'done';
    const ex = this.exercise;
    if (this.phase !== 'done' || !ex) return;
    setHint(`🎉 Bravo ! Tu as tenu le ${noteName(this.target()).solfege} pendant ${ex.goalSeconds} secondes.`, 'good');
    ui.resultTitle.textContent = resultMessage(ex.accuracy);
    ui.statAccuracy.textContent = `${Math.round(ex.accuracy * 100)} %`;
    ui.statDeviation.textContent = `${Math.round(ex.meanDeviation)} cents`;
    ui.statStreak.textContent = `${formatNumber(ex.bestStreak)} s`;
  }

  private renderProgress(busy: boolean): void {
    const range = this.ctx.range();
    ui.progressSubtitle.textContent = 'Tenir une note : chaque note de ta tessiture.';
    if (this.selected !== null && (this.selected < range.low || this.selected > range.high)) this.selected = null;
    const shown = this.selected ?? this.target();

    const tiles = [];
    for (let midi = range.low; midi <= range.high; midi++) tiles.push(noteStats(this.progress, midi));
    renderNoteMap(ui.noteMap, tiles, this.target(), shown);
    renderNoteDetails(ui.noteDetails, noteStats(this.progress, shown), (n) => formatNumber(n));

    ui.practiseNote.textContent = 'Travailler cette note';
    ui.practiseNote.hidden = shown === this.target();
    ui.practiseNote.disabled = busy;
  }
}

function resultMessage(accuracy: number): string {
  if (accuracy >= 0.8) return 'Très stable, excellent travail !';
  if (accuracy >= 0.5) return 'Bien joué ! Tu trouves la note de plus en plus vite.';
  return 'Réussi ! Avec un peu de pratique, tu resteras dans la cible plus longtemps.';
}
