/** One note of a song's melody, as written on the sheet music. */
export interface SongNote {
  /** Scientific pitch notation, in the key of the source sheet: "C4", "F#3", "Bb3". */
  note: string;
  /** Length in beats (1 = quarter note in 4/4). */
  beats: number;
  /**
   * Syllable sung on this note; ends with "-" when the word goes on: "lu-", "ne,".
   * "_" holds the previous syllable over this note too (a melisma).
   */
  lyric: string;
}

export interface Song {
  id: string;
  title: string;
  /** Composer or origin. Songs in the public repository must be in the public domain. */
  source: string;
  /** The melody, one entry per line of lyrics. */
  lines: SongNote[][];
}
