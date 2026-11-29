import { noteName, octaveOf } from './music';
import type { Level, NoteStats, Tendency } from './progress';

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
  notes: NoteStats[],
  targetMidi: number,
  selectedMidi: number,
): void {
  container.replaceChildren(
    ...notes.map((stats) => {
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
  const title = document.createElement('p');
  title.className = 'note-details-title';
  title.innerHTML = '<strong></strong> · <span></span>';
  title.querySelector('strong')!.textContent = noteLabel(stats.midi);
  title.querySelector('span')!.textContent = LEVEL_LABELS[stats.level];

  const rows: [string, string][] = [
    [
      'Essais',
      stats.abandons > 0
        ? `${stats.attempts} (dont ${stats.abandons} abandonné${stats.abandons > 1 ? 's' : ''})`
        : String(stats.attempts),
    ],
    ['Justesse récente', stats.recentAccuracy === null ? '–' : `${Math.round(stats.recentAccuracy * 100)} %`],
    [
      'Temps pour trouver la note',
      stats.recentTimeToPitch === null ? '–' : `${formatNumber(stats.recentTimeToPitch)} s`,
    ],
    ['Tendance', stats.tendency === null ? '–' : TENDENCY_LABELS[stats.tendency]],
  ];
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
