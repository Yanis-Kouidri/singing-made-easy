import './style.css';
import { FreeController } from './controllers/free';
import { HoldController } from './controllers/hold';
import { RangeTestController } from './controllers/rangeTest';
import { RepertoireController } from './controllers/repertoire';
import type { AppContext, ExerciseController, Frame } from './controllers/types';
import { VocaliseController } from './controllers/vocalise';
import { PitchGraph } from './graph';
import { centsFromTarget, freqToMidi, noteName } from './music';
import { PitchTracker } from './pitch';
import { CUSTOM, loadSettings, rangeFor, saveSettings, type Exercise } from './settings';
import { setHint, ui } from './ui';
import { versionInfo } from './version';
import { VOICE_TYPES, formatRange } from './voices';

/**
 * App shell: audio and microphone, the real-time loop, the exercise tabs
 * and the shared parts of the UI. Each exercise lives in a controller.
 */

const settings = loadSettings();
const graph = new PitchGraph(ui.graph);
let audioCtx: AudioContext | null = null;
let tracker: PitchTracker | null = null;
let referencePlaying = false;
let lastFrame = 0;

const ctx: AppContext = {
  settings,
  saveSettings: () => saveSettings(settings),
  range: () => rangeFor(settings),
  graph,
  render,
  ensureAudio,
  playReference,
  get referencePlaying() {
    return referencePlaying;
  },
};

const exercises: Record<Exercise, ExerciseController> = {
  hold: new HoldController(ctx),
  vocalise: new VocaliseController(ctx),
  free: new FreeController(ctx),
  repertoire: new RepertoireController(ctx),
};
const rangeTest = new RangeTestController(ctx);
const active = () => exercises[settings.exercise];
const isBusy = () => rangeTest.busy || active().busy;
/** The note the singer is compared with right now. */
const currentTarget = () => (rangeTest.busy ? settings.targetMidi : active().target());
/** Cents counted as in tune right now. */
const currentTolerance = () => (rangeTest.busy ? settings.tolerance : (active().tolerance?.() ?? settings.tolerance));

// ---------- Audio ----------

async function ensureAudio(withMic: boolean): Promise<AudioContext | null> {
  audioCtx ??= new AudioContext();
  if (audioCtx.state === 'suspended') await audioCtx.resume();
  if (!withMic || tracker) return audioCtx;
  try {
    tracker = await PitchTracker.create(audioCtx);
    lastFrame = performance.now();
    requestAnimationFrame(loop);
    return audioCtx;
  } catch (err) {
    console.error(err);
    setHint("Impossible d'accéder au micro. Autorise-le dans ton navigateur puis réessaie.", 'warn');
    return null;
  }
}

async function playReference(): Promise<void> {
  const audio = await ensureAudio(false);
  if (!audio) return;
  referencePlaying = true;
  render();
  await active().reference(audio);
  referencePlaying = false;
  render();
}

// ---------- Flow ----------

function stopAll(): void {
  if (rangeTest.busy) rangeTest.stop();
  else active().stop();
  render();
  setHint('Arrêté. Clique sur « Commencer » quand tu es prêt.');
}

function setExercise(next: Exercise): void {
  if (isBusy() || settings.exercise === next) return;
  active().reset();
  settings.exercise = next;
  saveSettings(settings);
  active().reset();
  render();
  setHint('Clique sur « Commencer » quand tu es prêt.');
}

// ---------- Real-time loop ----------

function loop(now: number): void {
  const dt = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;
  if (!tracker) return;

  const { freq, levelDb } = tracker.read();
  const controller = active();
  // The microphone may pick up the reference: ignore it while it plays.
  const heard = referencePlaying || controller.muted ? null : freq;
  if (!rangeTest.busy) controller.follow?.(heard);
  const target = currentTarget();
  const frame: Frame = {
    t: now / 1000,
    dt,
    freq: heard,
    cents: heard ? centsFromTarget(heard, target, true) : null,
  };

  rangeTest.onFrame(frame);
  controller.onFrame(frame);

  const tolerance = currentTolerance();
  const inTune = frame.cents !== null && Math.abs(frame.cents) <= tolerance;
  graph.push(frame.t, frame.cents === null ? null : target + frame.cents / 100, inTune);
  graph.draw(frame.t, tolerance);
  renderLive(frame, target, levelDb);

  requestAnimationFrame(loop);
}

// ---------- Rendering ----------

function render(): void {
  const { exercise } = settings;
  const vocalise = exercise === 'vocalise';
  const free = exercise === 'free';
  const busy = isBusy();

  const tabs: [HTMLButtonElement, Exercise][] = [
    [ui.tabHold, 'hold'],
    [ui.tabVocalise, 'vocalise'],
    [ui.tabFree, 'free'],
    [ui.tabRepertoire, 'repertoire'],
  ];
  for (const [tab, id] of tabs) {
    tab.setAttribute('aria-selected', String(id === exercise));
    tab.disabled = busy && id !== exercise;
  }

  renderVoiceOptions();
  ui.voice.value = settings.voice;
  ui.rangeText.textContent = formatRange(rangeFor(settings));
  ui.tolerance.value = String(settings.tolerance);
  for (const el of [ui.voice, ui.rangeTest, ui.tolerance]) el.disabled = busy;

  // Each exercise's own controls. Free singing keeps only the Start button.
  const hold = exercise === 'hold';
  const repertoire = exercise === 'repertoire';
  ui.voiceSettings.hidden = free;
  ui.fieldRow.hidden = free;
  ui.freeIntro.hidden = !free;
  ui.holdSettings.hidden = !hold;
  ui.goalField.hidden = !hold;
  ui.otherNote.hidden = !hold;
  ui.listen.hidden = free;
  ui.vocaliseSettings.hidden = !vocalise;
  ui.songSettings.hidden = !repertoire;
  ui.songLyrics.hidden = !repertoire;
  ui.tempoField.hidden = !vocalise;
  ui.liveCard.classList.toggle('free', free);
  ui.progressWrap.hidden = free;
  ui.progressCard.hidden = free || repertoire;

  ui.listen.textContent = active().referenceLabel?.() ?? (vocalise ? '🔊 Écouter le motif' : '🔊 Écouter la note');
  const stoppable = referencePlaying && !!active().canStopReference?.();
  ui.listen.disabled = (referencePlaying && !stoppable) || rangeTest.busy || !active().canPlayReference();
  ui.start.textContent = busy ? 'Arrêter' : 'Commencer';
  ui.start.classList.toggle('danger', busy);
  ui.start.disabled = false;

  // The active exercise shows its own result panel, if any.
  ui.result.hidden = true;
  ui.vocaliseResult.hidden = true;
  ui.songResult.hidden = true;
  ui.tuner.hidden = true;
  active().render(busy);
  rangeTest.render();
  syncGraph();
}

function renderVoiceOptions(): void {
  const options = VOICE_TYPES.map((v) => new Option(`${v.label} (${formatRange(v)})`, v.id));
  if (settings.customRange) {
    options.push(new Option(`Ma zone mesurée (${formatRange(settings.customRange)})`, CUSTOM));
  }
  ui.voice.replaceChildren(...options);
}

function syncGraph(): void {
  const setup = rangeTest.busy ? null : active().graphSetup();
  if (setup) {
    graph.setView(setup.view);
    graph.setTargets(setup.targets);
  } else {
    graph.setView({ windowSeconds: 6, lookAhead: 0 });
    graph.setTargets([{ start: -Infinity, end: Infinity, midi: currentTarget() }]);
  }
}

function renderLive(frame: Frame, target: number, levelDb: number): void {
  // Microphone level: -60 dB → empty, -10 dB → full.
  const level = Math.max(0, Math.min(1, (levelDb + 60) / 50));
  ui.micBar.style.width = `${level * 100}%`;

  const testing = rangeTest.busy;
  if (frame.freq === null || frame.cents === null) {
    ui.sungNote.textContent = '–';
    ui.cents.textContent = '';
    ui.cents.className = 'cents';
  } else {
    // Free singing names the followed note, which agrees with the hint and the cents.
    const sung = noteName(!testing && settings.exercise === 'free' ? target : freqToMidi(frame.freq));
    const rawCents = centsFromTarget(frame.freq, target, false);
    const otherOctave = !testing && Math.abs(rawCents - frame.cents) >= 600;
    ui.sungNote.textContent = `${sung.solfege} ${sung.scientific}${otherOctave ? ' (autre octave)' : ''}`;

    // During the range test, the distance to the target is meaningless.
    const inTune = Math.abs(frame.cents) <= currentTolerance();
    ui.cents.textContent = testing ? '' : `${frame.cents > 0 ? '+' : ''}${Math.round(frame.cents)} cents`;
    ui.cents.className = `cents ${inTune ? 'good' : 'off'}`;
  }

  if (testing) rangeTest.renderLive();
  else active().renderLive(frame);
}

// ---------- Events ----------

ui.tabHold.addEventListener('click', () => setExercise('hold'));
ui.tabVocalise.addEventListener('click', () => setExercise('vocalise'));
ui.tabFree.addEventListener('click', () => setExercise('free'));
ui.tabRepertoire.addEventListener('click', () => setExercise('repertoire'));
ui.voice.addEventListener('change', () => {
  settings.voice = ui.voice.value;
  for (const controller of Object.values(exercises)) controller.onVoiceChange();
  saveSettings(settings);
  render();
});
ui.rangeTest.addEventListener('click', () => {
  active().reset();
  void rangeTest.start();
});
ui.tolerance.addEventListener('change', () => {
  settings.tolerance = Number(ui.tolerance.value);
  saveSettings(settings);
});
ui.start.addEventListener('click', () => {
  if (isBusy()) stopAll();
  else void active().start();
});
ui.listen.addEventListener('click', () => {
  if (referencePlaying && active().canStopReference?.()) active().stopReference?.();
  else void playReference();
});
ui.noteMap.addEventListener('click', (event) => {
  const tile = (event.target as HTMLElement).closest<HTMLElement>('.note-tile');
  if (tile) active().selectTile(Number(tile.dataset.midi));
});
ui.practiseNote.addEventListener('click', () => active().practiseSelected());

const version = versionInfo(__APP_VERSION__, __COMMIT_SHA__);
ui.version.textContent = version.label;
ui.version.href = version.url;

render();
