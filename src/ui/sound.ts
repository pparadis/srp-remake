// Tiny WebAudio synth: no asset files. Silent until the first user gesture (autoplay policy),
// while muted, and in test builds. The mute flag lives in localStorage["srp:muted"].
import { MOVE_BUDGET, NORMAL_MOVE_POINTS, WORN_TIRES } from '../game/constants';

type SoundEvent =
  | 'lap'
  | 'finish'
  | 'low'
  | 'turn'
  | 'slingshot'
  | 'draft'
  | 'ready'
  // a place gained (a short rise) or lost (shorter, lower and quieter)
  | 'overtake'
  | 'overtaken'
  // the race start: one 'light' for each lamp, then 'green'
  | 'light'
  | 'green';

/** [frequency Hz, start s, length s] per note. */
const TONES: Record<
  SoundEvent,
  { wave: 'sine' | 'square' | 'triangle'; gain: number; notes: Array<[number, number, number]> }
> = {
  turn: { wave: 'sine', gain: 0.09, notes: [[880, 0, 0.1]] },
  light: { wave: 'square', gain: 0.05, notes: [[330, 0, 0.12]] },
  green: {
    wave: 'square',
    gain: 0.07,
    notes: [
      [660, 0, 0.45],
      [880, 0, 0.45]
    ]
  },
  overtake: {
    wave: 'triangle',
    gain: 0.09,
    notes: [
      [784, 0, 0.07],
      [1175, 0.07, 0.14]
    ]
  },
  overtaken: {
    wave: 'triangle',
    gain: 0.055,
    notes: [
      [440, 0, 0.07],
      [330, 0.07, 0.1]
    ]
  },
  lap: {
    wave: 'sine',
    gain: 0.12,
    notes: [
      [660, 0, 0.12],
      [880, 0.12, 0.2]
    ]
  },
  low: {
    wave: 'square',
    gain: 0.05,
    notes: [
      [440, 0, 0.1],
      [440, 0.18, 0.1]
    ]
  },
  slingshot: {
    wave: 'triangle',
    gain: 0.12,
    notes: [
      [392, 0, 0.08],
      [587, 0.07, 0.08],
      [880, 0.14, 0.18]
    ]
  },
  // tucked in behind a car: a soft low pair, then a brighter rising pair when the slingshot is ready
  draft: {
    wave: 'sine',
    gain: 0.07,
    notes: [
      [392, 0, 0.07],
      [494, 0.08, 0.1]
    ]
  },
  ready: {
    wave: 'triangle',
    gain: 0.1,
    notes: [
      [523, 0, 0.07],
      [659, 0.07, 0.07],
      [784, 0.14, 0.12]
    ]
  },
  finish: {
    wave: 'triangle',
    gain: 0.14,
    notes: [
      [523, 0, 0.15],
      [659, 0.15, 0.15],
      [784, 0.3, 0.15],
      [1047, 0.45, 0.5]
    ]
  }
};

export const SOUND_EVENTS = Object.keys(TONES) as SoundEvent[];

export function shouldPlay(event: SoundEvent, muted: boolean): boolean {
  return !muted && event in TONES;
}

// Every number of a car's move sound, to tune by ear.
const ENGINE = {
  /** Pitch in Hz: base + perPoint * move points. */
  baseHz: 80,
  perPointHz: 30,
  /** Length in s: base + perPoint * move points. */
  baseS: 0.07,
  perPointS: 0.015,
  /** A big move (this many points or more) revs up to `sweep` times its pitch. */
  bigFrom: NORMAL_MOVE_POINTS,
  sweep: 1.5,
  gain: 0.05,
  /** Other cars, engine and squeal, as a share of mine. */
  others: 0.3
} as const;

const SQUEAL = {
  hz: 1800,
  q: 5,
  /** A move this long squeals on any tires. */
  fastFrom: MOVE_BUDGET.baseMax,
  /** [gain, length s]: a fast move on good tires, then tires below 25%, 17% and 10%. */
  levels: [
    [0.2, 0.1],
    [0.28, 0.14],
    [0.38, 0.18],
    [0.5, 0.24]
  ]
} as const;

/** A wheel gun: [start s, length s] of each burst of noise. */
const AIR_GUN = {
  hz: 1100,
  q: 2,
  gain: 0.2,
  bursts: [
    [0, 0.09],
    [0.13, 0.07],
    [0.24, 0.14]
  ]
} as const;

/** What one move sounds like. `tire` is what the car had when it set off. */
export function moveSound(points: number, tire: number, mine: boolean, lockup = false) {
  const share = mine ? 1 : ENGINE.others;
  const hz = ENGINE.baseHz + ENGINE.perPointHz * points;
  const marks = WORN_TIRES.filter((mark) => tire < mark.below).length;
  // a lock-up (#271) is the loudest squeal there is
  const squeal = lockup
    ? SQUEAL.levels[3]
    : marks
      ? SQUEAL.levels[marks]
      : points >= SQUEAL.fastFrom
        ? SQUEAL.levels[0]
        : undefined;
  return {
    hz,
    endHz: points >= ENGINE.bigFrom ? hz * ENGINE.sweep : hz,
    length: ENGINE.baseS + ENGINE.perPointS * points,
    gain: ENGINE.gain * share,
    squeal: squeal ? { gain: squeal[0] * share, length: squeal[1] } : null
  };
}

const MUTE_KEY = 'srp:muted';

export function isMuted(): boolean {
  try {
    return window.localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setMuted(muted: boolean) {
  try {
    window.localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
  } catch {
    // ignore: the flag then only lasts for this page
  }
  memoryMuted = muted;
}

// Fallback when storage is blocked: still honour the toggle for this page.
let memoryMuted: boolean | null = null;
export function currentlyMuted() {
  return memoryMuted ?? isMuted();
}

type Ctx = Pick<
  AudioContext,
  | 'currentTime'
  | 'destination'
  | 'state'
  | 'resume'
  | 'createOscillator'
  | 'createGain'
  | 'sampleRate'
  | 'createBuffer'
  | 'createBufferSource'
  | 'createBiquadFilter'
>;

/** `makeContext` is injectable so the scheduling can be tested without a browser. */
export function createSynth(makeContext: () => Ctx | null, muted: () => boolean = currentlyMuted) {
  let ctx: Ctx | null = null;

  // a gain that starts at `gain` and has died away after `length`
  function fading(audio: Ctx, gain: number, at: number, length: number) {
    const amp = audio.createGain();
    amp.gain.setValueAtTime(gain, at);
    amp.gain.exponentialRampToValueAtTime(0.0001, at + length);
    amp.connect(audio.destination);
    return amp;
  }

  // a short burst of noise through a narrow band: the tires, and the wheel gun
  function playNoise(
    audio: Ctx,
    { hz, q }: { hz: number; q: number },
    gain: number,
    length: number,
    after = 0
  ) {
    const t0 = audio.currentTime + after;
    const buffer = audio.createBuffer(1, Math.ceil(audio.sampleRate * length), audio.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i += 1) samples[i] = Math.random() * 2 - 1;
    const source = audio.createBufferSource();
    source.buffer = buffer;
    const band = audio.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = hz;
    band.Q.value = q;
    source.connect(band).connect(fading(audio, gain, t0, length));
    source.start(t0);
  }

  return {
    /** Call from a user gesture: browsers only let audio start from one. */
    unlock() {
      try {
        ctx ??= makeContext();
        if (ctx?.state === 'suspended') void ctx.resume();
      } catch {
        ctx = null;
      }
    },
    play(event: SoundEvent) {
      if (!ctx || !shouldPlay(event, muted())) return;
      try {
        const { wave, gain, notes } = TONES[event];
        const t0 = ctx.currentTime;
        for (const [freq, start, length] of notes) {
          const osc = ctx.createOscillator();
          osc.type = wave;
          osc.frequency.value = freq;
          osc.connect(fading(ctx, gain, t0 + start, length));
          osc.start(t0 + start);
          osc.stop(t0 + start + length + 0.02);
        }
      } catch {
        // audio is a nicety, never a failure
      }
    },
    /** My pit stop: the wheel gun. */
    playAirGun() {
      if (!ctx || muted()) return;
      try {
        for (const [start, length] of AIR_GUN.bursts) {
          playNoise(ctx, AIR_GUN, AIR_GUN.gain, length, start);
        }
      } catch {
        // audio is a nicety, never a failure
      }
    },
    /** One car's move: the engine, and the tires when the move is hard on them. */
    playMove(points: number, tire: number, mine: boolean, lockup = false) {
      if (!ctx || muted()) return;
      try {
        const { hz, endHz, length, gain, squeal } = moveSound(points, tire, mine, lockup);
        const t0 = ctx.currentTime;
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(hz, t0);
        osc.frequency.exponentialRampToValueAtTime(endHz, t0 + length);
        osc.connect(fading(ctx, gain, t0, length));
        osc.start(t0);
        osc.stop(t0 + length + 0.02);
        if (squeal) playNoise(ctx, SQUEAL, squeal.gain, squeal.length);
      } catch {
        // audio is a nicety, never a failure
      }
    }
  };
}

const synth = createSynth(() =>
  import.meta.env.MODE === 'test' || typeof AudioContext === 'undefined' ? null : new AudioContext()
);

export const play = synth.play;
export const playMove = synth.playMove;
export const playAirGun = synth.playAirGun;

/** Arms the first-gesture unlock; main.ts calls it once. */
export function initSound() {
  const unlock = () => {
    synth.unlock();
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);
}
