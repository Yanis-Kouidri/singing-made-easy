import type { Song } from './types';

const n = (note: string, beats: number, lyric: string) => ({ note, beats, lyric });

/** French traditional song (18th century), in C major, first verse. */
export const AU_CLAIR_DE_LA_LUNE: Song = {
  id: 'au-clair-de-la-lune',
  title: 'Au clair de la lune',
  source: 'Chanson traditionnelle française',
  lines: [
    [
      n('C4', 1, 'Au'), n('C4', 1, 'clair'), n('C4', 1, 'de'), n('D4', 1, 'la'),
      n('E4', 2, 'lu-'), n('D4', 2, 'ne,'),
      n('C4', 1, 'mon'), n('E4', 1, 'a-'), n('D4', 1, 'mi'), n('D4', 1, 'Pier-'),
      n('C4', 4, 'rot,'),
    ],
    [
      n('C4', 1, 'Prê-'), n('C4', 1, 'te-'), n('C4', 1, 'moi'), n('D4', 1, 'ta'),
      n('E4', 2, 'plu-'), n('D4', 2, 'me'),
      n('C4', 1, 'pour'), n('E4', 1, 'é-'), n('D4', 1, 'crire'), n('D4', 1, 'un'),
      n('C4', 4, 'mot.'),
    ],
    [
      n('D4', 1, 'Ma'), n('D4', 1, 'chan-'), n('D4', 1, 'del-'), n('D4', 1, 'l’est'),
      n('A3', 2, 'mor-'), n('A3', 2, 'te,'),
      n('D4', 1, 'je'), n('C4', 1, 'n’ai'), n('B3', 1, 'plus'), n('A3', 1, 'de'),
      n('G3', 4, 'feu.'),
    ],
    [
      n('C4', 1, 'Ou-'), n('C4', 1, 'vre-'), n('C4', 1, 'moi'), n('D4', 1, 'ta'),
      n('E4', 2, 'por-'), n('D4', 2, 'te'),
      n('C4', 1, 'pour'), n('E4', 1, 'l’a-'), n('D4', 1, 'mour'), n('D4', 1, 'de'),
      n('C4', 4, 'Dieu.'),
    ],
  ],
};
