/** Page elements and small UI helpers shared by the exercises. */

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export const ui = {
  tabHold: $<HTMLButtonElement>('tab-hold'),
  tabVocalise: $<HTMLButtonElement>('tab-vocalise'),
  tabFree: $<HTMLButtonElement>('tab-free'),
  tabRepertoire: $<HTMLButtonElement>('tab-repertoire'),
  songSettings: $('song-settings'),
  song: $<HTMLSelectElement>('song'),
  songSource: $('song-source'),
  songMode: $<HTMLSelectElement>('song-mode'),
  songTempoField: $('song-tempo-field'),
  songTempo: $<HTMLSelectElement>('song-tempo'),
  songGuideField: $('song-guide-field'),
  songGuide: $<HTMLInputElement>('song-guide'),
  songDown: $<HTMLButtonElement>('song-down'),
  songUp: $<HTMLButtonElement>('song-up'),
  songKey: $('song-key'),
  songNotes: $('song-notes'),
  songWarning: $('song-warning'),
  songLyrics: $('song-lyrics'),
  songResult: $('song-result'),
  songResultTitle: $('song-result-title'),
  songScore: $('song-score'),
  songRetry: $<HTMLButtonElement>('song-retry'),
  voiceSettings: $('voice-settings'),
  freeIntro: $('free-intro'),
  fieldRow: $('field-row'),
  liveCard: $('live-card'),
  tuner: $('tuner'),
  tunerNeedle: $('tuner-needle'),
  progressWrap: $('progress-wrap'),
  progressCard: $('progress-card'),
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

export type HintTone = 'good' | 'off' | 'warn' | '';

export function setHint(text: string, tone: HintTone = ''): void {
  if (ui.hint.textContent !== text) ui.hint.textContent = text;
  ui.hint.className = `hint ${tone}`;
}

/** Formats a number for the French UI, e.g. "1,5". */
export function formatNumber(n: number, digits = 1): string {
  return n.toLocaleString('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** Which way to correct, given the distance to the target in cents. */
export function directionHint(cents: number, tolerance: number): [string, 'good' | 'off'] {
  if (Math.abs(cents) <= tolerance) return ['✓ C’est juste, tiens-la !', 'good'];
  const far = Math.abs(cents) > 150;
  return cents > 0
    ? [far ? '↓↓ Bien trop haut, descends' : '↓ Un peu trop haut, descends légèrement', 'off']
    : [far ? '↑↑ Bien trop bas, monte' : '↑ Un peu trop bas, monte légèrement', 'off'];
}

/** Moves a progress bar to `share` (0–1) with a caption. */
export function setProgress(share: number, text: string): void {
  ui.progressBar.style.width = `${Math.min(100, Math.max(0, share * 100))}%`;
  ui.progressText.textContent = text;
}
