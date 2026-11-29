import './style.css';
import { HoldExercise } from './exercise';
import { PitchGraph, type TargetNote } from './graph';
import { centsFromTarget, freqToMidi, midiToFreq, noteName } from './music';
import { PitchTracker } from './pitch';
import {
  addAttempt,
  attemptFromExercise,
  loadProgress,
  noteStats,
  saveProgress,
  type Outcome,
} from './progress';
import { noteLabel, renderNoteDetails, renderNoteMap, renderVocaliseDetails } from './progressView';
import { playNote, playSequence, playTicks, type Playback } from './tone';
import { versionInfo } from './version';
import {
  PATTERNS,
  TEMPOS,
  VocaliseRun,
  patternById,
  patternNotes,
  rootRange,
  type NoteResult,
} from './vocalise';
import {
  addVocaliseAttempt,
  attemptFromRun,
  loadVocaliseProgress,
  saveVocaliseProgress,
  vocaliseStats,
} from './vocaliseProgress';
import {
  VOICE_TYPES,
  clampToRange,
  closestVoiceType,
  formatRange,
  randomNote,
  type Range,
} from './voices';

type Exercise = 'hold' | 'vocalise';
type Mode =
  | 'idle'
  | 'test-low'
  | 'test-high'
  // Hold-a-note exercise.
  | 'reference'
  | 'singing'
  | 'done'
  // Vocalise exercise: listen to the pattern, count-in, sing it, results.
  | 'v-listen'
  | 'v-countdown'
  | 'v-singing'
  | 'v-done';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const ui = {
  tabHold: $<HTMLButtonElement>('tab-hold'),
  tabVocalise: $<HTMLButtonElement>('tab-vocalise'),
  voice: $<HTMLSelectElement>('voice'),
  rangeText: $('range-text'),
  rangeTest: $<HTMLButtonElement>('range-test'),
  holdSettings: $('hold-settings'),
  noteDown: $<HTMLButtonElement>('note-down'),
  noteUp: $<HTMLButtonElement>('note-up'),
  noteName: $('note-name'),
  noteDetail: $('note-detail'),
  vocaliseSettings: $('vocalise-settings'),
  pattern: $<HTMLSelectElement>('pattern'),
  rootDown: $<HTMLButtonElement>('root-down'),
  rootUp: $<HTMLButtonElement>('root-up'),
  rootName: $('root-name'),
  patternNotes: $('pattern-notes'),
  tolerance: $<HTMLSelectElement>('tolerance'),
  tempoField: $('tempo-field'),
  tempo: $<HTMLSelectElement>('tempo'),
  goalField: $('goal-field'),
  goal: $<HTMLSelectElement>('goal'),
  start: $<HTMLButtonElement>('start'),
  listen: $<HTMLButtonElement>('listen'),
  otherNote: $<HTMLButtonElement>('other-note'),
  hint: $('hint'),
  sungNote: $('sung-note'),
  cents: $('cents'),
  graph: $<HTMLCanvasElement>('graph'),
  progressBar: $('progress-bar'),
  progressText: $('progress-text'),
  micBar: $('mic-bar'),
  result: $('result'),
  resultTitle: $('result-title'),
  statAccuracy: $('stat-accuracy'),
  statDeviation: $('stat-deviation'),
  statStreak: $('stat-streak'),
  retry: $<HTMLButtonElement>('retry'),
  next: $<HTMLButtonElement>('next'),
  vocaliseResult: $('vocalise-result'),
  vocaliseResultTitle: $('vocalise-result-title'),
  vocaliseNotes: $('vocalise-notes'),
  vocaliseRetry: $<HTMLButtonElement>('vocalise-retry'),
  vocaliseNext: $<HTMLButtonElement>('vocalise-next'),
  progressSubtitle: $('progress-subtitle'),
  noteMap: $('note-map'),
  noteDetails: $('note-details'),
  practiseNote: $<HTMLButtonElement>('practise-note'),
  version: $<HTMLAnchorElement>('version'),
};

// ---------- Settings (persisted in the browser) ----------

interface Settings {
  exercise: Exercise;
  /** Id of one of VOICE_TYPES, or 'custom' for the measured range. */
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
}

const CUSTOM = 'custom';
const STORAGE_KEY = 'sme-settings';
/** Voice ids used by earlier versions, mapped to the current ones. */
const LEGACY_VOICE_IDS: Record<string, string> = { basse: 'bass', baryton: 'baritone' };

function loadSettings(): Settings {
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
  };
  let s = defaults;
  try {
    s = { ...defaults, ...JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') };
  } catch {
    // Unreadable data: fall back to the defaults.
  }
  s.voice = LEGACY_VOICE_IDS[s.voice] ?? s.voice;
  if (s.voice !== CUSTOM && !VOICE_TYPES.some((v) => v.id === s.voice)) s.voice = defaults.voice;
  if (s.exercise !== 'hold' && s.exercise !== 'vocalise') s.exercise = defaults.exercise;
  s.patternId = patternById(s.patternId).id;
  if (!TEMPOS.some((t) => t.seconds === s.noteDuration)) s.noteDuration = defaults.noteDuration;
  const r = rangeFor(s);
  if (s.targetMidi < r.low || s.targetMidi > r.high) s.targetMidi = r.low;
  s.vocaliseRoot = clampRoot(s, s.vocaliseRoot);
  return s;
}

function saveSettings(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Storage unavailable (private browsing…): not a problem.
  }
}

function rangeFor(s: Settings): Range {
  if (s.voice === CUSTOM && s.customRange) return s.customRange;
  return VOICE_TYPES.find((v) => v.id === s.voice) ?? VOICE_TYPES[0];
}

/** Keeps the vocalise root where the whole pattern fits the voice range. */
function clampRoot(s: Settings, root: number): number {
  const roots = rootRange(rangeFor(s), patternById(s.patternId));
  return roots ? clampToRange(roots, root) : rangeFor(s).low;
}

// ---------- State ----------

const settings = loadSettings();
let mode: Mode = 'idle';
let audioCtx: AudioContext | null = null;
let tracker: PitchTracker | null = null;
let exercise: HoldExercise | null = null;
let referencePlaying = false;
let lastFrame = 0;

/** A vocalise in progress, timed on the `performance.now()` clock in seconds. */
interface VocaliseSession {
  notes: number[];
  noteDuration: number;
  countdownStart: number;
  singStart: number;
  targets: TargetNote[];
  run: VocaliseRun;
  playback: Playback;
}
let session: VocaliseSession | null = null;

let progress = loadProgress();
let vocaliseProgress = loadVocaliseProgress();
/** Tile shown in the progress details; follows the current note until a tile is clicked. */
let selectedMidi: number | null = null;
/** Shorter attempts are ignored when abandoned (e.g. a misclick). */
const MIN_VOICED_SECONDS_TO_RECORD = 0.5;

/** Range test: readings in progress and the low note found. */
const TEST_SAMPLES = 90; // ≈ 1.5 s of voice at 60 frames/s
let testSamples: number[] = [];
let testLow = 0;
let testIgnoreUntil = 0;

const graph = new PitchGraph(ui.graph);
/** Formats a number for the French UI, e.g. "1,5". */
const formatNumber = (n: number, digits = 1) =>
  n.toLocaleString('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const isTesting = () => mode === 'test-low' || mode === 'test-high';
const isVocalising = () => mode === 'v-listen' || mode === 'v-countdown' || mode === 'v-singing';
const isBusy = () => mode === 'reference' || mode === 'singing' || isTesting() || isVocalising();
const nowSeconds = () => performance.now() / 1000;
const currentPattern = () => patternById(settings.patternId);
const currentRoots = () => rootRange(rangeFor(settings), currentPattern());

// ---------- Audio ----------

async function ensureAudio(withMic: boolean): Promise<boolean> {
  audioCtx ??= new AudioContext();
  if (audioCtx.state === 'suspended') await audioCtx.resume();
  if (!withMic || tracker) return true;
  try {
    tracker = await PitchTracker.create(audioCtx);
    lastFrame = performance.now();
    requestAnimationFrame(loop);
    return true;
  } catch (err) {
    console.error(err);
    setHint("Impossible d'accéder au micro. Autorise-le dans ton navigateur puis réessaie.", 'warn');
    return false;
  }
}

async function playReference(): Promise<void> {
  if (!(await ensureAudio(false)) || !audioCtx) return;
  referencePlaying = true;
  render();
  if (settings.exercise === 'vocalise') {
    const notes = patternNotes(currentPattern(), settings.vocaliseRoot);
    playSequence(audioCtx, notes.map(midiToFreq), settings.noteDuration);
    await new Promise((resolve) => setTimeout(resolve, notes.length * settings.noteDuration * 1000));
  } else {
    await playNote(audioCtx, midiToFreq(settings.targetMidi));
  }
  referencePlaying = false;
  render();
}

// ---------- Hold-a-note flow ----------

async function startExercise(): Promise<void> {
  if (!(await ensureAudio(true))) return;
  exercise = new HoldExercise(settings.tolerance, settings.goal);
  graph.clear();
  setMode('reference');
  await playReference();
  if (mode === 'reference') setMode('singing');
}

function recordAttempt(ex: HoldExercise, outcome: Outcome): void {
  progress = addAttempt(progress, attemptFromExercise(ex, settings.targetMidi, outcome));
  saveProgress(progress);
}

/** Changes the note to sing, always within the selected voice range. */
function setTarget(midi: number): void {
  settings.targetMidi = clampToRange(rangeFor(settings), midi);
  selectedMidi = null; // the details follow the new target
  saveSettings();
  render();
}

/**
 * Low-to-high progression, one semitone at a time. After the top of the
 * range, start again from the lowest note.
 */
function nextNoteUp(): number {
  const r = rangeFor(settings);
  return settings.targetMidi >= r.high ? r.low : settings.targetMidi + 1;
}

// ---------- Vocalise flow ----------

/** Plays the pattern, counts the singer in, then listens to them sing it. */
async function startVocalise(): Promise<void> {
  if (!currentRoots() || !(await ensureAudio(true)) || !audioCtx) return;
  session?.playback.stop();

  const notes = patternNotes(currentPattern(), settings.vocaliseRoot);
  const d = settings.noteDuration;
  const audioStart = audioCtx.currentTime + 0.15;
  const toPerf = nowSeconds() - audioCtx.currentTime; // audio clock → performance clock
  const countdownAudio = audioStart + (notes.length + 0.5) * d;
  const singAudio = countdownAudio + 3 * d;

  const melody = playSequence(audioCtx, notes.map(midiToFreq), d, audioStart);
  const ticks = playTicks(audioCtx, [0, 1, 2].map((i) => countdownAudio + i * d));
  const steps = (start: number) => notes.map((midi, i) => ({ start: start + i * d, end: start + (i + 1) * d, midi }));

  session = {
    notes,
    noteDuration: d,
    countdownStart: countdownAudio + toPerf,
    singStart: singAudio + toPerf,
    targets: [...steps(audioStart + toPerf), ...steps(singAudio + toPerf)],
    run: new VocaliseRun(notes, d, settings.tolerance),
    playback: {
      stop() {
        melody.stop();
        ticks.stop();
      },
    },
  };
  exercise = null;
  graph.clear();
  setMode('v-listen');
}

function recordVocalise(s: VocaliseSession, abandoned: boolean): void {
  const attempt = attemptFromRun(s.run, settings.patternId, settings.vocaliseRoot, abandoned);
  vocaliseProgress = addVocaliseAttempt(vocaliseProgress, attempt);
  saveVocaliseProgress(vocaliseProgress);
}

/** Changes the vocalise's starting note, keeping the whole pattern in range. */
function setRoot(root: number): void {
  settings.vocaliseRoot = clampRoot(settings, root);
  selectedMidi = null;
  saveSettings();
  if (mode === 'v-done') setMode('idle');
  else render();
}

/** Next starting note, a semitone up; after the top, back to the lowest. */
function nextRootUp(): number {
  const roots = currentRoots();
  if (!roots) return settings.vocaliseRoot;
  return settings.vocaliseRoot >= roots.high ? roots.low : settings.vocaliseRoot + 1;
}

// ---------- Common flow ----------

function stopAll(): void {
  if (mode === 'singing' && exercise && exercise.voicedTime >= MIN_VOICED_SECONDS_TO_RECORD) {
    recordAttempt(exercise, 'abandoned');
  }
  if (session && isVocalising()) {
    session.playback.stop();
    if (mode === 'v-singing' && session.run.voicedTime >= MIN_VOICED_SECONDS_TO_RECORD) {
      recordVocalise(session, true);
    }
  }
  exercise = null;
  session = null;
  setMode('idle');
  setHint('Arrêté. Clique sur « Commencer » quand tu es prêt.');
}

function setExercise(next: Exercise): void {
  if (isBusy() || settings.exercise === next) return;
  settings.exercise = next;
  selectedMidi = null;
  saveSettings();
  exercise = null;
  session = null;
  setMode('idle');
  setHint('Clique sur « Commencer » quand tu es prêt.');
}

// ---------- Range test ----------

async function startRangeTest(): Promise<void> {
  if (!(await ensureAudio(true))) return;
  exercise = null;
  session = null;
  testSamples = [];
  graph.clear();
  setMode('test-low');
}

function collectTestSample(t: number, freq: number | null): void {
  if (!freq || t < testIgnoreUntil) return;
  const midi = freqToMidi(freq);
  // For the high note, ignore anything that still sounds like the low one.
  if (mode === 'test-high' && midi < testLow + 3) return;

  testSamples.push(midi);
  if (testSamples.length < TEST_SAMPLES) return;

  if (mode === 'test-low') {
    testLow = median(testSamples);
    testSamples = [];
    testIgnoreUntil = t + 1; // give the singer time to take a breath
    setMode('test-high');
  } else {
    finishRangeTest(testLow, median(testSamples));
  }
}

function finishRangeTest(lowMidi: number, highMidi: number): void {
  const low = Math.round(lowMidi);
  const high = Math.round(highMidi);
  if (high - low < 5) {
    setMode('idle');
    setHint('Les deux notes étaient trop proches. Relance le test en allant un peu plus loin.', 'warn');
    return;
  }
  // On a wide enough range, keep a semitone of margin on each side.
  const margin = high - low >= 9 ? 1 : 0;
  settings.customRange = { low: low + margin, high: high - margin };
  settings.voice = CUSTOM;
  settings.targetMidi = settings.customRange.low;
  settings.vocaliseRoot = clampRoot(settings, settings.customRange.low);
  saveSettings();
  setMode('idle');
  const closest = closestVoiceType({ low, high });
  setHint(
    `Ta zone : ${formatRange({ low, high })}. Ta voix est proche d'une voix de ${closest.label.toLowerCase()}.`,
    'good',
  );
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1];
}

function setMode(next: Mode): void {
  mode = next;
  render();
}

// ---------- Real-time loop ----------

/** The note the singer is being compared with right now. */
function currentTarget(): number {
  if (session && (mode === 'v-singing' || mode === 'v-done')) {
    const i = session.run.currentIndex;
    return session.notes[i ?? session.notes.length - 1];
  }
  return settings.exercise === 'vocalise' && !isTesting() ? settings.vocaliseRoot : settings.targetMidi;
}

function loop(now: number): void {
  const dt = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;
  if (!tracker) return;

  const { freq, levelDb } = tracker.read();
  const t = now / 1000;

  if (session && mode === 'v-listen' && t >= session.countdownStart) setMode('v-countdown');
  if (session && mode === 'v-countdown' && t >= session.singStart) setMode('v-singing');

  // The microphone may pick up the reference notes: ignore them while they play.
  const listening = !referencePlaying && mode !== 'v-listen' && mode !== 'v-countdown';
  const target = currentTarget();
  const cents = freq && listening ? centsFromTarget(freq, target, true) : null;

  if (isTesting() && listening) collectTestSample(t, freq);

  if (mode === 'singing' && exercise) {
    exercise.update(dt, cents);
    if (exercise.done) {
      recordAttempt(exercise, 'success');
      setMode('done');
    }
  }

  if (mode === 'v-singing' && session) {
    session.run.update(t - session.singStart, dt, freq ? freqToMidi(freq) : null);
    if (session.run.finished) {
      recordVocalise(session, false);
      setMode('v-done');
    }
  }

  graph.push(t, cents === null ? null : target + cents / 100, cents !== null && Math.abs(cents) <= settings.tolerance);
  graph.draw(t, settings.tolerance);
  renderLive(t, listening ? freq : null, cents, target, levelDb);

  requestAnimationFrame(loop);
}

// ---------- Rendering ----------

function renderVoiceOptions(): void {
  const options = VOICE_TYPES.map((v) => new Option(`${v.label} (${formatRange(v)})`, v.id));
  if (settings.customRange) {
    options.push(new Option(`Ma zone mesurée (${formatRange(settings.customRange)})`, CUSTOM));
  }
  ui.voice.replaceChildren(...options);
}

function syncGraph(): void {
  if (session && (isVocalising() || mode === 'v-done')) {
    graph.setView({ windowSeconds: 8, lookAhead: 3 });
    graph.setTargets(session.targets);
  } else {
    graph.setView({ windowSeconds: 6, lookAhead: 0 });
    graph.setTargets([{ start: -Infinity, end: Infinity, midi: currentTarget() }]);
  }
}

function render(): void {
  const vocalise = settings.exercise === 'vocalise';
  const busy = isBusy();
  const range = rangeFor(settings);

  ui.tabHold.setAttribute('aria-selected', String(!vocalise));
  ui.tabVocalise.setAttribute('aria-selected', String(vocalise));
  ui.tabHold.disabled = busy && vocalise;
  ui.tabVocalise.disabled = busy && !vocalise;

  renderVoiceOptions();
  ui.voice.value = settings.voice;
  ui.rangeText.textContent = formatRange(range);
  ui.tolerance.value = String(settings.tolerance);
  for (const el of [ui.voice, ui.rangeTest, ui.tolerance]) el.disabled = busy;

  ui.holdSettings.hidden = vocalise;
  ui.goalField.hidden = vocalise;
  ui.otherNote.hidden = vocalise;
  ui.vocaliseSettings.hidden = !vocalise;
  ui.tempoField.hidden = !vocalise;
  ui.listen.textContent = vocalise ? '🔊 Écouter le motif' : '🔊 Écouter la note';
  ui.listen.disabled = referencePlaying || isTesting() || isVocalising();
  ui.start.textContent = busy ? 'Arrêter' : 'Commencer';
  ui.start.classList.toggle('danger', busy);
  ui.start.disabled = false;

  if (vocalise) renderVocaliseSettings(busy);
  else renderHoldSettings(busy, range);

  if (mode === 'reference') setHint('🔊 Écoute bien la note…');
  if (mode === 'v-listen') setHint('🔊 Écoute bien le motif…');
  if (mode === 'test-low') {
    setHint('Test 1/2 : chante ta note la plus grave, confortable et sans forcer, et tiens-la…');
  }
  if (mode === 'test-high') {
    setHint('Test 2/2 : maintenant ta note la plus aiguë, toujours sans forcer, et tiens-la…');
  }

  renderHoldResult();
  renderVocaliseResult();
  renderProgress(range, busy);
  syncGraph();
}

function renderHoldSettings(busy: boolean, range: Range): void {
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

  const goal = exercise?.goalSeconds ?? settings.goal;
  const inTuneTime = exercise?.inTuneTime ?? 0;
  ui.progressBar.style.width = `${Math.min(100, (inTuneTime / goal) * 100)}%`;
  ui.progressText.textContent = `${formatNumber(inTuneTime)} / ${goal} s`;
}

function renderVocaliseSettings(busy: boolean): void {
  const roots = currentRoots();
  ui.pattern.value = settings.patternId;
  ui.tempo.value = String(settings.noteDuration);
  ui.pattern.disabled = busy;
  ui.tempo.disabled = busy;
  ui.rootDown.disabled = busy || !roots || settings.vocaliseRoot <= roots.low;
  ui.rootUp.disabled = busy || !roots || settings.vocaliseRoot >= roots.high;
  ui.start.disabled = !roots;
  ui.listen.disabled ||= !roots;

  if (!busy && mode !== 'v-done') {
    ui.progressBar.style.width = '0%';
    ui.progressText.textContent = `${currentPattern().intervals.length} notes`;
  }
  if (!roots) {
    ui.rootName.textContent = '–';
    ui.patternNotes.textContent = 'Ta tessiture est trop étroite pour ce motif.';
    return;
  }

  ui.rootName.textContent = noteLabel(settings.vocaliseRoot);
  ui.patternNotes.textContent = patternNotes(currentPattern(), settings.vocaliseRoot).map(noteLabel).join(' – ');
  ui.vocaliseNext.textContent =
    settings.vocaliseRoot >= roots.high
      ? `Recommencer depuis ${noteLabel(roots.low)}`
      : `Motif suivant (départ ${noteLabel(settings.vocaliseRoot + 1)})`;
}

function renderHoldResult(): void {
  ui.result.hidden = mode !== 'done';
  if (mode !== 'done' || !exercise) return;
  setHint(`🎉 Bravo ! Tu as tenu le ${noteName(settings.targetMidi).solfege} pendant ${exercise.goalSeconds} secondes.`, 'good');
  ui.resultTitle.textContent = resultMessage(exercise.accuracy);
  ui.statAccuracy.textContent = `${Math.round(exercise.accuracy * 100)} %`;
  ui.statDeviation.textContent = `${Math.round(exercise.meanDeviation)} cents`;
  ui.statStreak.textContent = `${formatNumber(exercise.bestStreak)} s`;
}

function renderVocaliseResult(): void {
  ui.vocaliseResult.hidden = mode !== 'v-done';
  if (mode !== 'v-done' || !session) return;
  const results = session.run.results;
  const reached = results.filter((r) => r.reached).length;

  if (session.run.success) setHint('🎉 Motif réussi, toutes les notes étaient justes !', 'good');
  else setHint(`${reached} note${reached > 1 ? 's' : ''} juste${reached > 1 ? 's' : ''} sur ${results.length}.`, 'off');
  ui.vocaliseResultTitle.textContent = session.run.success
    ? 'Bravo ! Tu peux passer au motif suivant.'
    : 'Réécoute le motif et recommence : repère les notes en orange.';
  ui.vocaliseNotes.replaceChildren(...results.map(noteChip));
  ui.progressBar.style.width = '100%';
  ui.progressText.textContent = `${reached} / ${results.length} notes`;
}

function noteChip(result: NoteResult): HTMLLIElement {
  const chip = document.createElement('li');
  chip.className = `note-chip ${result.reached ? 'good' : 'off'}`;
  let detail = '✓';
  if (!result.reached) {
    detail =
      result.meanCents === null ? 'pas entendue' : result.meanCents > 0 ? '↑ trop haut' : '↓ trop bas';
  }
  chip.textContent = `${noteLabel(result.midi)} ${detail}`;
  return chip;
}

function renderProgress(range: Range, busy: boolean): void {
  if (settings.exercise === 'vocalise') {
    renderVocaliseProgress(busy);
    return;
  }
  ui.progressSubtitle.textContent = 'Tenir une note : chaque note de ta tessiture.';
  if (selectedMidi !== null && (selectedMidi < range.low || selectedMidi > range.high)) selectedMidi = null;
  const shown = selectedMidi ?? settings.targetMidi;

  const tiles = [];
  for (let midi = range.low; midi <= range.high; midi++) tiles.push(noteStats(progress, midi));
  renderNoteMap(ui.noteMap, tiles, settings.targetMidi, shown);
  renderNoteDetails(ui.noteDetails, noteStats(progress, shown), (n) => formatNumber(n));

  ui.practiseNote.textContent = 'Travailler cette note';
  ui.practiseNote.hidden = shown === settings.targetMidi;
  ui.practiseNote.disabled = busy;
}

function renderVocaliseProgress(busy: boolean): void {
  const pattern = currentPattern();
  const roots = currentRoots();
  ui.progressSubtitle.textContent = `${pattern.label} : chaque note de départ possible.`;
  if (!roots) {
    ui.noteMap.replaceChildren();
    ui.noteDetails.replaceChildren();
    ui.practiseNote.hidden = true;
    return;
  }
  if (selectedMidi !== null && (selectedMidi < roots.low || selectedMidi > roots.high)) selectedMidi = null;
  const shown = selectedMidi ?? settings.vocaliseRoot;

  const tiles = [];
  for (let root = roots.low; root <= roots.high; root++) {
    tiles.push({ midi: root, level: vocaliseStats(vocaliseProgress, pattern.id, root).level });
  }
  renderNoteMap(ui.noteMap, tiles, settings.vocaliseRoot, shown);
  renderVocaliseDetails(ui.noteDetails, vocaliseStats(vocaliseProgress, pattern.id, shown), patternNotes(pattern, shown));

  ui.practiseNote.textContent = 'Partir de cette note';
  ui.practiseNote.hidden = shown === settings.vocaliseRoot;
  ui.practiseNote.disabled = busy;
}

function renderLive(t: number, freq: number | null, cents: number | null, target: number, levelDb: number): void {
  // Microphone level: -60 dB → empty, -10 dB → full.
  const level = Math.max(0, Math.min(1, (levelDb + 60) / 50));
  ui.micBar.style.width = `${level * 100}%`;

  const testing = isTesting();
  if (freq === null || cents === null) {
    ui.sungNote.textContent = '–';
    ui.cents.textContent = '';
    ui.cents.className = 'cents';
    if (mode === 'singing' && !referencePlaying) setHint('Chante la note sur « aaa »…');
  } else {
    const sung = noteName(freqToMidi(freq));
    const rawCents = centsFromTarget(freq, target, false);
    const otherOctave = !testing && Math.abs(rawCents - cents) >= 600;
    ui.sungNote.textContent = `${sung.solfege} ${sung.scientific}${otherOctave ? ' (autre octave)' : ''}`;

    // During the range test, the distance to the target is meaningless.
    const inTune = Math.abs(cents) <= settings.tolerance;
    ui.cents.textContent = testing ? '' : `${cents > 0 ? '+' : ''}${Math.round(cents)} cents`;
    ui.cents.className = `cents ${inTune ? 'good' : 'off'}`;
    if (mode === 'singing' && !referencePlaying) setHint(...directionHint(cents, settings.tolerance));
  }

  if (mode === 'singing' && exercise) {
    ui.progressBar.style.width = `${exercise.progress * 100}%`;
    ui.progressText.textContent = `${formatNumber(exercise.inTuneTime)} / ${exercise.goalSeconds} s`;
  }
  if (testing) {
    ui.progressBar.style.width = `${(testSamples.length / TEST_SAMPLES) * 100}%`;
    ui.progressText.textContent = mode === 'test-low' ? 'Étape 1/2' : 'Étape 2/2';
  }
  if (session && mode === 'v-countdown') {
    setHint(`À toi dans ${Math.max(1, Math.ceil((session.singStart - t) / session.noteDuration))}…`);
  }
  if (session && mode === 'v-singing') {
    const i = session.run.currentIndex;
    if (i !== null) {
      const label = `Note ${i + 1}/${session.notes.length} : ${noteLabel(session.notes[i])}`;
      if (cents === null) setHint(`${label}, chante !`);
      else setHint(`${label} · ${directionHint(cents, settings.tolerance)[0]}`, directionHint(cents, settings.tolerance)[1]);
    }
    ui.progressBar.style.width = `${session.run.progress * 100}%`;
    ui.progressText.textContent = `Note ${Math.min(session.notes.length, (i ?? session.notes.length - 1) + 1)}/${session.notes.length}`;
  }
}

function directionHint(cents: number, tolerance: number): [string, 'good' | 'off'] {
  if (Math.abs(cents) <= tolerance) return ['✓ C’est juste, tiens-la !', 'good'];
  const far = Math.abs(cents) > 150;
  return cents > 0
    ? [far ? '↓↓ Bien trop haut, descends' : '↓ Un peu trop haut, descends légèrement', 'off']
    : [far ? '↑↑ Bien trop bas, monte' : '↑ Un peu trop bas, monte légèrement', 'off'];
}

function resultMessage(accuracy: number): string {
  if (accuracy >= 0.8) return 'Très stable, excellent travail !';
  if (accuracy >= 0.5) return 'Bien joué ! Tu trouves la note de plus en plus vite.';
  return 'Réussi ! Avec un peu de pratique, tu resteras dans la cible plus longtemps.';
}

function setHint(text: string, tone: 'good' | 'off' | 'warn' | '' = ''): void {
  if (ui.hint.textContent !== text) ui.hint.textContent = text;
  ui.hint.className = `hint ${tone}`;
}

// ---------- Events ----------

ui.pattern.replaceChildren(...PATTERNS.map((p) => new Option(p.label, p.id)));
ui.tempo.replaceChildren(...TEMPOS.map((t) => new Option(`${t.label} (${formatNumber(t.seconds)} s par note)`, String(t.seconds))));

ui.tabHold.addEventListener('click', () => setExercise('hold'));
ui.tabVocalise.addEventListener('click', () => setExercise('vocalise'));
ui.voice.addEventListener('change', () => {
  settings.voice = ui.voice.value;
  settings.vocaliseRoot = clampRoot(settings, rangeFor(settings).low);
  setTarget(rangeFor(settings).low);
});
ui.noteDown.addEventListener('click', () => setTarget(settings.targetMidi - 1));
ui.noteUp.addEventListener('click', () => setTarget(settings.targetMidi + 1));
ui.pattern.addEventListener('change', () => {
  settings.patternId = ui.pattern.value;
  setRoot(settings.vocaliseRoot);
});
ui.tempo.addEventListener('change', () => {
  settings.noteDuration = Number(ui.tempo.value);
  saveSettings();
});
ui.rootDown.addEventListener('click', () => setRoot(settings.vocaliseRoot - 1));
ui.rootUp.addEventListener('click', () => setRoot(settings.vocaliseRoot + 1));
ui.rangeTest.addEventListener('click', () => void startRangeTest());
ui.tolerance.addEventListener('change', () => {
  settings.tolerance = Number(ui.tolerance.value);
  saveSettings();
});
ui.goal.addEventListener('change', () => {
  settings.goal = Number(ui.goal.value);
  saveSettings();
  render();
});
ui.start.addEventListener('click', () => {
  if (isBusy()) stopAll();
  else if (settings.exercise === 'vocalise') void startVocalise();
  else void startExercise();
});
ui.listen.addEventListener('click', () => void playReference());
ui.otherNote.addEventListener('click', () => {
  setTarget(randomNote(rangeFor(settings), settings.targetMidi));
  void playReference();
});
ui.retry.addEventListener('click', () => void startExercise());
ui.next.addEventListener('click', () => {
  setTarget(nextNoteUp());
  void startExercise();
});
ui.vocaliseRetry.addEventListener('click', () => void startVocalise());
ui.vocaliseNext.addEventListener('click', () => {
  setRoot(nextRootUp());
  void startVocalise();
});

ui.noteMap.addEventListener('click', (event) => {
  const tile = (event.target as HTMLElement).closest<HTMLElement>('.note-tile');
  if (!tile) return;
  selectedMidi = Number(tile.dataset.midi);
  render();
});
ui.practiseNote.addEventListener('click', () => {
  if (selectedMidi === null) return;
  if (settings.exercise === 'vocalise') setRoot(selectedMidi);
  else setTarget(selectedMidi);
  void playReference();
});

const version = versionInfo(__APP_VERSION__, __COMMIT_SHA__);
ui.version.textContent = version.label;
ui.version.href = version.url;

render();
