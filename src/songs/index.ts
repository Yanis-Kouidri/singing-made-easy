import { AU_CLAIR_DE_LA_LUNE } from './auClairDeLaLune';
import type { Song } from './types';

export type { Song, SongNote } from './types';

/** The repertoire, in the order shown to the singer. Public-domain songs only. */
export const SONGS: Song[] = [AU_CLAIR_DE_LA_LUNE];

export function songById(id: string): Song {
  return SONGS.find((s) => s.id === id) ?? SONGS[0];
}
