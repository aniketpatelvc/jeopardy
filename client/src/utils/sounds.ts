/**
 * Every sound in the game, made on the spot with Web Audio: original music and effects, no recordings, nothing to download.
 * Each cue writes its notes to `out` from time `at` and works on any context, so it can also be rendered offline.
 */
type Voice = { type?: OscillatorType; gain?: number; attack?: number; to?: number };
type Score = (ctx: BaseAudioContext, out: AudioNode, at: number) => void;

const NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const pitch = (note: string) => 440 * 2 ** ((NAMES.indexOf(note.slice(0, -1)) - 9) / 12 + Number(note.slice(-1)) - 4);

/** One plucked note: a quick attack, then a fade. `to` slides the pitch. */
function tone(ctx: BaseAudioContext, out: AudioNode, at: number, hz: number, length: number, { type = 'triangle', gain = 0.3, attack = 0.006, to }: Voice = {}) {
  const osc = ctx.createOscillator();
  const amp = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(hz, at);
  if (to) osc.frequency.exponentialRampToValueAtTime(to, at + length);
  amp.gain.setValueAtTime(0.0001, at);
  amp.gain.exponentialRampToValueAtTime(gain, at + attack);
  amp.gain.exponentialRampToValueAtTime(0.0001, at + length);
  osc.connect(amp).connect(out);
  osc.start(at);
  osc.stop(at + length + 0.02);
}

/** A mallet: the note with a soft octave on top. */
const bell: (...args: [BaseAudioContext, AudioNode, number, string, number, number?]) => void = (ctx, out, at, note, length, gain = 0.3) => {
  tone(ctx, out, at, pitch(note), length, { gain });
  tone(ctx, out, at, pitch(note) * 2, length * 0.6, { type: 'sine', gain: gain * 0.35 });
};
const drum = (ctx: BaseAudioContext, out: AudioNode, at: number, note: string) => tone(ctx, out, at, pitch(note) * 1.25, 0.9, { type: 'sine', gain: 0.75, to: pitch(note) });

/** The thinking tune: 16 bars of 4 at 128 beats a minute, 30 seconds exactly. */
const BEAT = 60 / 128;
export const TUNE_SECONDS = 64 * BEAT;
const MELODY = [
  'D5 .5,F5 .5,- .5,G5 .5,F5 1,D5 1', 'Bb4 .5,D5 .5,- .5,F5 .5,D5 2', 'C5 .5,Eb5 .5,- .5,G5 .5,Eb5 1,C5 1', 'A4 .5,C5 .5,Eb5 .5,D5 .5,C5 2',
  'D5 .5,F5 .5,- .5,G5 .5,F5 1,D5 1', 'G5 1,F5 .5,D5 .5,Bb4 2', 'Eb5 .5,G5 .5,Bb5 1,A5 .5,G5 .5,Eb5 1', 'F5 1.5,Eb5 .5,C5 1,A4 1',
  'G5 1,Eb5 1,Bb5 1,G5 1', 'G5 .5,Bb5 .5,G5 .5,E5 .5,Db5 2', 'F5 1,D5 1,Bb4 1,D5 1', 'B4 .5,D5 .5,F5 1,G5 2',
  'Eb5 .5,D5 .5,C5 .5,Eb5 .5,G5 2', 'F5 .5,Eb5 .5,C5 .5,A4 .5,F5 2', 'Bb4 .5,D5 .5,F5 .5,G5 .5,Bb5 2', '- 4',
];
const CHORDS = [
  'Bb2 F2 D4 F4', 'G2 D2 D4 G4', 'C3 G2 Eb4 G4', 'F2 C3 Eb4 A4', 'Bb2 F2 D4 F4', 'G2 D2 D4 G4', 'Eb2 Bb2 Eb4 G4', 'F2 C3 Eb4 A4',
  'Eb2 Bb2 Eb4 G4', 'E2 Bb2 Db4 G4', 'F2 Bb2 D4 F4', 'G2 D3 F4 B4', 'C3 G2 Eb4 G4', 'F2 C3 Eb4 A4', 'Bb2 F2 D4 F4', '',
];
const think: Score = (ctx, out, at) => {
  MELODY.forEach((bar, n) => {
    let beat = n * 4;
    for (const [note, beats] of bar.split(',').map((x) => x.split(' '))) {
      if (note !== '-') bell(ctx, out, at + beat * BEAT, note, Math.max(0.35, Number(beats) * BEAT * 1.15), 0.26);
      beat += Number(beats);
    }
  });
  CHORDS.forEach((chord, n) => {
    if (!chord) return;
    const [low, high, ...pair] = chord.split(' ');
    [low, high].forEach((note, half) => {
      const start = at + (n * 4 + half * 2) * BEAT;
      tone(ctx, out, start, pitch(note), 0.42, { gain: 0.34 });
      pair.forEach((p) => tone(ctx, out, start + BEAT, pitch(p), 0.16, { type: 'sine', gain: 0.13 }));
    });
  });
  drum(ctx, out, at + 60 * BEAT, 'F2');
  drum(ctx, out, at + 61.5 * BEAT, 'Bb1');
};

const scores = {
  /** Someone buzzed in */
  buzz: (ctx, out, at) => {
    tone(ctx, out, at, 700, 0.12, { type: 'square', gain: 0.38 });
    tone(ctx, out, at + 0.09, 1050, 0.32, { type: 'square', gain: 0.38 });
  },
  correct: (ctx, out, at) => ['G5', 'B5', 'D6', 'G6'].forEach((note, n) => bell(ctx, out, at + n * 0.085, note, n === 3 ? 0.9 : 0.35, 0.3)),
  wrong: (ctx, out, at) =>
    [0, 0.24].forEach((late, n) => [146, 155].forEach((hz) => tone(ctx, out, at + late, hz, n ? 0.6 : 0.2, { type: 'sawtooth', gain: 0.3, attack: 0.012 }))),
  /** The clue ended with nobody answering */
  timeUp: (ctx, out, at) => [0, 0.2, 0.4].forEach((late) => tone(ctx, out, at + late, 494, 0.16, { type: 'square', gain: 0.34 })),
  dailyDouble: (ctx, out, at) => {
    for (let n = 0; n < 10; n++) tone(ctx, out, at + n * 0.075, 330 * 1.13 ** n, 0.16, { type: 'sawtooth', gain: 0.12, to: 330 * 1.13 ** (n + 5) });
    ['Bb4', 'D5', 'F5', 'Bb5'].forEach((note) => bell(ctx, out, at + 0.8, note, 1.3, 0.17));
  },
  /** The board filling in */
  board: (ctx, out, at) => {
    const run = ['Bb4', 'D5', 'F5', 'G5', 'Bb5', 'D6'];
    for (let n = 0; n < 20; n++) tone(ctx, out, at + n * 0.08, pitch(run[(n * 5 + (n >> 2)) % run.length]), 0.14, { gain: 0.4 });
  },
  final: (ctx, out, at) => {
    drum(ctx, out, at, 'F2');
    ['F4', 'Bb4', 'D5', 'F5'].forEach((note) => bell(ctx, out, at + 0.35, note, 1.6, 0.18));
  },
  win: (ctx, out, at) => {
    ['F4 0', 'F4 .16', 'F4 .32', 'Bb4 .48', 'D5 .8', 'F5 1.12'].forEach((x) => {
      const [note, late] = x.split(' ');
      bell(ctx, out, at + Number(late), note, 0.45, 0.28);
    });
    ['Bb4', 'D5', 'F5', 'Bb5'].forEach((note) => bell(ctx, out, at + 1.5, note, 2, 0.2));
    drum(ctx, out, at + 1.5, 'Bb1');
  },
  think,
} satisfies Record<string, Score>;
export type Cue = keyof typeof scores;
export const score: Record<Cue, Score> = scores;

/* ---------- Playing them ---------- */

let context: AudioContext | null = null;
let master: AudioNode | null = null;

/** The page's one audio context. Browsers keep it silent until someone taps the page once. */
export function audio() {
  if (!context && typeof AudioContext !== 'undefined') {
    context = new AudioContext();
    const limit = context.createDynamicsCompressor(); // Overlapping cues must not crackle
    limit.connect(context.destination);
    master = limit;
  }
  return context;
}

/** Plays a cue now and returns how to stop it. Silent, not queued, while the browser holds sound back. */
export function play(cue: Cue, volume = 0.8, delay = 0) {
  const ctx = audio();
  if (!ctx || !master || ctx.state !== 'running') return () => {};
  performance.mark(`sound:${cue}`);
  const out = ctx.createGain();
  out.gain.value = volume;
  out.connect(master);
  score[cue](ctx, out, ctx.currentTime + 0.02 + delay);
  return () => {
    out.gain.setTargetAtTime(0, ctx.currentTime, 0.08);
    window.setTimeout(() => out.disconnect(), 600);
  };
}
