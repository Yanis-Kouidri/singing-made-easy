/** Something scheduled on the audio clock that can be cut short. */
export interface Playback {
  stop(): void;
  /** Resolves when the sound is over, or as soon as it is cut short. */
  readonly ended: Promise<void>;
}

/**
 * Plays a reference note with a soft timbre (filtered triangle wave),
 * more pleasant and easier to imitate than a pure sine wave.
 */
export function playNote(ctx: AudioContext, freq: number, duration = 1.6): Playback {
  return playbackOf([scheduleNote(ctx, freq, ctx.currentTime, duration, 0.35)]);
}

/**
 * Plays notes back to back, each lasting `noteDuration` seconds, starting
 * at `startAt` on the audio clock.
 */
export function playSequence(
  ctx: AudioContext,
  freqs: number[],
  noteDuration: number,
  startAt = ctx.currentTime,
): Playback {
  return playbackOf(freqs.map((freq, i) => scheduleNote(ctx, freq, startAt + i * noteDuration, noteDuration, 0.08)));
}

/** Plays a melody whose notes have their own lengths in seconds, from `startAt` on the audio clock. */
export function playMelody(
  ctx: AudioContext,
  notes: { freq: number; seconds: number }[],
  startAt = ctx.currentTime + 0.05,
): Playback {
  let t = startAt;
  return playbackOf(
    notes.map(({ freq, seconds }) => {
      const osc = scheduleNote(ctx, freq, t, seconds, 0.08);
      t += seconds;
      return osc;
    }),
  );
}

/** Plays one continuous sound that slides through `segments`, whose times are in seconds on the audio clock. */
export function playGlide(
  ctx: AudioContext,
  segments: { start: number; end: number; fromFreq: number; toFreq: number }[],
): Playback {
  const start = segments[0].start;
  const highest = Math.max(...segments.flatMap((s) => [s.fromFreq, s.toFreq]));
  const osc = scheduleNote(ctx, highest, start, segments.at(-1)!.end - start, 0.08);
  osc.frequency.setValueAtTime(segments[0].fromFreq, start);
  // An exponential ramp in frequency is a steady slide in pitch.
  for (const s of segments) osc.frequency.exponentialRampToValueAtTime(s.toFreq, s.end);
  return playbackOf([osc]);
}

/** Short, soft clicks to count the singer in, one per `times` entry (audio clock). */
export function playTicks(ctx: AudioContext, times: number[]): Playback {
  return playbackOf(
    times.map((t) => {
      const osc = ctx.createOscillator();
      osc.frequency.value = 1500;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.15, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.06);
      return osc;
    }),
  );
}

function scheduleNote(
  ctx: AudioContext,
  freq: number,
  start: number,
  duration: number,
  release: number,
): OscillatorNode {
  const attack = 0.03;
  const end = start + duration;
  const level = 0.35;

  const osc = ctx.createOscillator();
  osc.type = 'triangle';
  osc.frequency.value = freq;

  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = Math.min(4000, freq * 6);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0, start);
  gain.gain.linearRampToValueAtTime(level, start + attack);
  gain.gain.setValueAtTime(level, end - release);
  gain.gain.linearRampToValueAtTime(0, end);

  osc.connect(filter).connect(gain).connect(ctx.destination);
  osc.start(start);
  osc.stop(end + 0.05);
  return osc;
}

/** Several playbacks handled as one. */
export function together(playbacks: Playback[]): Playback {
  return {
    ended: Promise.all(playbacks.map((p) => p.ended)).then(() => {}),
    stop() {
      for (const p of playbacks) p.stop();
    },
  };
}

/** Oscillators handled as one sound; the last of the list must be the last to end. */
function playbackOf(oscillators: OscillatorNode[]): Playback {
  let finish = () => {};
  const ended = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const last = oscillators.at(-1);
  if (last) last.onended = finish;
  else finish();
  return {
    ended,
    stop() {
      finish();
      for (const osc of oscillators) {
        try {
          osc.stop();
        } catch {
          // Already stopped.
        }
      }
    },
  };
}
