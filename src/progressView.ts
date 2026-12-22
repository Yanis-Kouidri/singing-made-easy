import { noteName, octaveOf } from './music';
import type { Level, NoteStats, Tendency } from './progress';
import type { VocaliseStats } from './vocaliseProgress';

/** One tile of the map: a note (or a pattern's starting note) and its level. */
export interface MapTile {
  midi: number;
  level: Level;
}

/** Rendering of the progress map: one tile per note of the voice range. */

export const LEVEL_LABELS: Record<Level, string> = {
  new: 'Pas encore travaillée',
  difficult: 'Difficile',
  learning: 'En cours',
  mastered: 'Maîtrisée',
};

const TENDENCY_LABELS: Record<Tendency, string> = {
  sharp: '↑ plutôt trop haut',
  flat: '↓ plutôt trop bas',
  centered: '✓ bien centrée',
};

/** Full note label for the UI, e.g. "Sol♯2". */
export function noteLabel(midi: number): string {
  return `${noteName(midi).solfege}${octaveOf(midi)}`;
}

export function renderNoteMap(
  container: HTMLElement,
  tiles: MapTile[],
  targetMidi: number,
  selectedMidi: number,
): void {
  container.replaceChildren(
    ...tiles.map((stats) => {
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'note-tile';
      tile.dataset.midi = String(stats.midi);
      tile.dataset.level = stats.level;
      tile.classList.toggle('is-target', stats.midi === targetMidi);
      tile.setAttribute('aria-pressed', String(stats.midi === selectedMidi));
      tile.title = `${noteLabel(stats.midi)} : ${LEVEL_LABELS[stats.level]}`;
      tile.textContent = noteLabel(stats.midi);
      return tile;
    }),
  );
}

export function renderNoteDetails(
  container: HTMLElement,
  stats: NoteStats,
  formatNumber: (n: number) => string,
): void {
  renderDetails(container, noteLabel(stats.midi), stats.level, [
    ['Essais', attemptsText(stats.attempts, stats.abandons)],
    ['Justesse récente', percent(stats.recentAccuracy)],
    [
      'Temps pour trouver la note',
      stats.recentTimeToPitch === null ? '–' : `${formatNumber(stats.recentTimeToPitch)} s`,
    ],
    ['Tendance', stats.tendency === null ? '–' : TENDENCY_LABELS[stats.tendency]],
  ]);
}

/** Details of a pattern sung from one starting note. */
export function renderVocaliseDetails(container: HTMLElement, stats: VocaliseStats, notes: number[]): void {
  const weak = stats.weakNote;
  renderDetails(container, `Départ ${noteLabel(stats.root)}`, stats.level, [
    ['Essais', attemptsText(stats.attempts, stats.abandons)],
    ['Motifs réussis récemment', percent(stats.recentSuccessRate)],
    [
      'Note à travailler',
      weak === null
        ? stats.brokenGlide
          ? 'Aucune, mais la voix a cassé en glissant'
          : stats.attempts > 0
            ? 'Aucune'
            : '–'
        : `${noteLabel(notes[weak.index])} (${ordinal(weak.index + 1)} note)` +
          (weak.tendency && weak.tendency !== 'centered' ? `, ${TENDENCY_LABELS[weak.tendency]}` : ''),
    ],
  ]);
}

function attemptsText(attempts: number, abandons: number): string {
  return abandons > 0
    ? `${attempts} (dont ${abandons} abandonné${abandons > 1 ? 's' : ''})`
    : String(attempts);
}

function percent(share: number | null): string {
  return share === null ? '–' : `${Math.round(share * 100)} %`;
}

function ordinal(n: number): string {
  return n === 1 ? '1re' : `${n}e`;
}

function renderDetails(container: HTMLElement, heading: string, level: Level, rows: [string, string][]): void {
  const title = document.createElement('p');
  title.className = 'note-details-title';
  title.innerHTML = '<strong></strong> · <span></span>';
  title.querySelector('strong')!.textContent = heading;
  title.querySelector('span')!.textContent = LEVEL_LABELS[level];

  const list = document.createElement('dl');
  list.className = 'stats';
  for (const [label, value] of rows) {
    const row = document.createElement('div');
    const dt = document.createElement('dt');
    const dd = document.createElement('dd');
    dt.textContent = label;
    dd.textContent = value;
    row.append(dt, dd);
    list.append(row);
  }

  container.replaceChildren(title, list);
}
