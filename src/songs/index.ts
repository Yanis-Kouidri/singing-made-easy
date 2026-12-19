import { AU_CLAIR_DE_LA_LUNE } from './auClairDeLaLune';
import type { Song } from './types';

export type { Song, SongNote } from './types';

/**
 * Personal songs, one per file in `local/` with a default export. That folder
 * is ignored by git: songs still under copyright stay on the singer's
 * computer and are never published.
 */
const LOCAL_SONGS = Object.values(import.meta.glob<Song>('./local/*.ts', { eager: true, import: 'default' }));

/** The repertoire, in the order shown to the singer: the public-domain songs, then the local ones. */
export const SONGS: Song[] = [AU_CLAIR_DE_LA_LUNE, ...LOCAL_SONGS];

export function songById(id: string): Song {
  return SONGS.find((s) => s.id === id) ?? SONGS[0];
}
