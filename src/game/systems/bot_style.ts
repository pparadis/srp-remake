// The bots' drivers (#347): parameter sets for the Normal scorer (botSystem), one habit each that a player can see.
// A race carries an integer seed; `personalityOf(seed, carId)` is a pure function of the two, so the
// same seed always gives the same grid of drivers. Seed 0 is the neutral baseline (everyone
// "balanced", a Normal bot with no taste but the tow). Humans and the autopilot never get one.
// Documented in docs/bot-system.md; this table is the single source of the numbers.
import { must } from '../must';

export type PersonalityKey = 'balanced' | 'adaptive' | 'shadow' | 'loner' | 'roamer';

export interface Personality {
  key: PersonalityKey;
  // Shown next to the bot's name in the standings.
  label: string;
  // What to expect of it, shown when the player follows the car.
  line?: string;
  // Points per point the remaining moves' even share of the cycle budget shrinks (0 = front-loads).
  shareWeight: number;
  // How much of the inner lane's value (LANE_SPAN) the driver sees: the lane is shorter, so every
  // move is worth about 0.6 cells more per lane inward. 0 ignores the geometry.
  innerLane: number;
  // Points added to a lane change between main lanes (negative: avoids them).
  laneChange: number;
  // Points per car passed by the move.
  overtake: number;
  // Points for ending in the tow of a car: it saves wear and opens the slingshot (#39). Negative: stays out of it.
  tow: number;
}

const BASE: Personality = {
  key: 'balanced',
  label: 'Balanced',
  shareWeight: 2,
  innerLane: 0,
  laneChange: 0,
  overtake: 0,
  tow: 2
};

export const PERSONALITIES: Record<PersonalityKey, Personality> = {
  balanced: BASE,
  // Hard's own taste, not drawn from the seed: no quirks, front-loads the cycle, values the inner lane
  // (measured: Hard with a seeded quirky style lost its edge over Normal; with an inner lane of 0.6 it only ties it,
  // #148).
  adaptive: { ...BASE, key: 'adaptive', label: 'Adaptive', shareWeight: 0, innerLane: 0.9 },
  // The even spending is a habit to see, and what holds it level: the tow alone made it the best by 2 places.
  shadow: {
    ...BASE,
    key: 'shadow',
    label: 'Shadow',
    line: 'Sits in your tow, then slings past.',
    shareWeight: 90,
    innerLane: 0.15,
    laneChange: 1,
    overtake: 22,
    tow: 17
  },
  // The inner lane pays for the tow it does without.
  loner: {
    ...BASE,
    key: 'loner',
    label: 'Loner',
    line: 'Hates traffic: pulls out and passes.',
    shareWeight: 0,
    innerLane: 1.85,
    laneChange: 0,
    overtake: 20,
    tow: -8
  },
  // Living on the outside costs a turn in 50 and came last by 3 places: it changes lanes all the time instead.
  roamer: {
    ...BASE,
    key: 'roamer',
    label: 'Roamer',
    line: 'Goes flat out and uses the whole track.',
    shareWeight: 10,
    innerLane: 0.4,
    laneChange: 8,
    overtake: 23,
    tow: 6
  }
};

// The five styles before #347, as championships and saved races still name them, and a server or a page of that time.
const OLD_STYLES: Record<string, PersonalityKey> = {
  steady: 'shadow',
  defender: 'shadow',
  racer: 'loner',
  strategist: 'loner',
  pusher: 'roamer'
};

/** The driver of a stored or sent key: an old style is the new driver nearest to it, an unknown key drives neutral. */
export function personalityFor(key: string): Personality {
  const now = OLD_STYLES[key] ?? key;
  return Object.values(PERSONALITIES).find((p) => p.key === now) ?? PERSONALITIES.balanced;
}

/**
 * The key to send to a page: one opened before #347 breaks on a new name, and every page reads the old one.
 * shortcut: the old names stay on the wire, send the key itself once no page from before #347 can be open.
 */
export function sentStyle<T extends string>(key: T): T {
  // The type is the reader's: `personalityFor` takes both kinds.
  return (Object.keys(OLD_STYLES).find((old) => OLD_STYLES[old] === key) ?? key) as T;
}

// What Hard adds to its personality: it reads the field instead of only its own plan, and goes for the tow harder.
export const HARD_ADAPT = { overtake: 14, tow: 5, innerLane: 0.3 } as const;
// Points between the inner and the outer lane at innerLane = 1: the geometry alone, about 0.6 cells a lane a move. The
// tire price of a lane is already in the score (#268).
export const LANE_SPAN = 12;
// Points lost per move point above the pace the car can keep to the flag (bot_plan `sustainablePace`).
export const PACE_WEIGHT = 30;
// Points a bot charges each point of a push over its cap, on top of the expected lock-up (#271): set so that bots push
// on a few moves in a hundred (a cell gained is 10 points).
export const PUSH_RELUCTANCE = 13;
// A bot only gets that price while its tire and fuel after the push cover this share of the drive left to the flag or its
// next stop; else it pays PACE_WEIGHT. At 1 bots hardly pushed in longer races (0.5% of moves over 8 laps); with no check
// 0.9 of 4 cars ran dry there (0.2 without pushes, 0.45 at 0.8).
export const PUSH_COVER = 0.8;

// Easy: seeded noise on every score (points, 10 = one cell), and the chance it ignores its style.
export const EASY_NOISE = 25;
export const EASY_IGNORE_STYLE = 0.3;

export const SEEDED_STYLES: PersonalityKey[] = ['shadow', 'loner', 'roamer'];

// FNV-style integer mix (no Math.random anywhere in the engine).
function mix(...parts: number[]): number {
  let h = 0x811c9dc5;
  for (const p of parts) {
    h = Math.imul(h ^ (p | 0), 0x01000193);
    h ^= h >>> 15;
    h = Math.imul(h, 0x2c1b3c6d);
    h ^= h >>> 12;
    h = Math.imul(h, 0x297a2d39);
    h ^= h >>> 15;
  }
  return h >>> 0;
}

/** The dice of a car's `pushes`-th push (#271), 0 to 99: a lock-up when below the odds. Solo races only roll these. */
export function lockupRoll(seed: number, carId: number, pushes: number): number {
  return mix(seed, PUSH_SALT, carId, pushes) % 100;
}
const PUSH_SALT = 0x70757368;

export function personalityOf(seed: number, carId: number): Personality {
  return PERSONALITIES[styleKeyOf(seed, carId)];
}

// The drivers of a race are one shuffled deck, dealt over and over: any three cars in a row are three different drivers,
// and each car's driver is uniform over seeds.
export function styleKeyOf(seed: number, carId: number): PersonalityKey {
  if (!seed) return 'balanced';
  const deck = [...SEEDED_STYLES];
  for (let i = deck.length - 1; i > 0; i -= 1) swap(deck, i, mix(seed, 0, i) % (i + 1));
  return must(deck[(carId - 1) % deck.length], 'style in the deck');
}

function swap<T>(items: T[], i: number, j: number) {
  const held = must(items[i], 'item to swap');
  items[i] = must(items[j], 'item to swap');
  items[j] = held;
}

// Uniform [0, 1) from integers: the seeded dice of Easy.
export function unit(...parts: number[]): number {
  return mix(...parts) / 4294967296;
}

export const MAX_SEED = 0x7fffffff;

// Fresh seed for a new race, only at the boundary (server start of a race, solo scene).
export function normalizeSeed(value: unknown): number {
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 && n <= MAX_SEED ? n : 0;
}

// Play order of the cars (carIds): the pole sitter first. Without it car 1 would move first every
// round wherever the seed put it on the grid and win every tie (equal pace finishes on the same turn).
// `slots` is a grid the caller dealt itself (a season's reversed grid), the seed's otherwise.
export function turnOrderOf(seed: number, n: number, slots = gridSlots(seed, n)): number[] {
  const order: number[] = [];
  slots.forEach((slot, i) => (order[slot] = i + 1));
  return order;
}

// The race seed also shuffles the grid: `gridSlots(seed, n)[i]` is the starting slot (0 = pole) of
// car i + 1. Seed 0 keeps car order = grid order. A seeded Fisher-Yates, pure.
export function gridSlots(seed: number, n: number): number[] {
  const slots = Array.from({ length: n }, (_item, i) => i);
  if (!seed) return slots;
  for (let i = n - 1; i > 0; i -= 1) {
    const j = mix(seed, 0x6721d, i) % (i + 1);
    swap(slots, i, j);
  }
  return slots;
}
