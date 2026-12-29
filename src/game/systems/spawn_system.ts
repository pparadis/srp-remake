import type { Car } from '../types/car';
import type { TrackCell, TrackData } from '../types/track';
import { createMoveCycle } from './move_budget_system';
import { MAIN_LANES, PIT_LANE } from '../constants';
import { must } from '../must';
import { buildLaneSequence } from './lane_sequence';
import { gridSlots } from './bot_style';
import { lapCountAtSpawn } from './lap_progress';

interface SpawnOptions {
  totalCars?: number;
  humanCount?: number;
  botCount?: number;
}

interface CarPaint {
  /** Texture key loaded in BootScene, and the name of its picture in public/assets/kenney. */
  sprite: string;
  color: string;
  /** The color of its pattern (a stripe, a nose, a checkered tail...), which the picture and `carPlate` both draw. */
  pattern: string;
  /** Its number: white with a navy rim, or navy with a white one. */
  digits: 'light' | 'dark';
}

// The paint job of car 1 to MAX_CARS (#348): known by its number and its pattern, not by color alone.
const CAR_PAINTS: readonly CarPaint[] = [
  { sprite: 'car-red', color: '#cc2a16', pattern: '#f2f5f0', digits: 'light' },
  { sprite: 'car-blue', color: '#2459b8', pattern: '#f2f5f0', digits: 'light' },
  { sprite: 'car-yellow', color: '#ffc928', pattern: '#1d1e24', digits: 'dark' },
  { sprite: 'car-green', color: '#69b52d', pattern: '#1d1e24', digits: 'light' },
  { sprite: 'car-black', color: '#2b2d35', pattern: '#ffc23d', digits: 'light' },
  { sprite: 'car-orange', color: '#f07a1a', pattern: '#ffe9c2', digits: 'dark' },
  { sprite: 'car-white', color: '#f2f5f0', pattern: '#cc2a16', digits: 'dark' },
  { sprite: 'car-teal', color: '#0e9c9c', pattern: '#f2f5f0', digits: 'light' },
  { sprite: 'car-purple', color: '#7044ae', pattern: '#f2f5f0', digits: 'light' },
  { sprite: 'car-pink', color: '#f48bb4', pattern: '#1d1e24', digits: 'dark' },
  { sprite: 'car-tan', color: '#ddbb82', pattern: '#7a2430', digits: 'dark' }
];
export const CAR_SPRITES = CAR_PAINTS.map((paint) => paint.sprite);

export function carPaint(index: number): CarPaint {
  return must(CAR_PAINTS[index % CAR_PAINTS.length], 'car paint');
}
export function carColor(index: number) {
  return carPaint(index).color;
}
// Placeholders: `createRace` gives every car the setup suggested for the race.
const DEFAULT_SETUPS: Car['setup'][] = [
  { compound: 'hard', psi: { fl: 23, fr: 23, rl: 21, rr: 21 }, wing: 'medium' },
  { compound: 'hard', psi: { fl: 24, fr: 24, rl: 22, rr: 22 }, wing: 'medium' },
  { compound: 'hard', psi: { fl: 25, fr: 25, rl: 23, rr: 23 }, wing: 'medium' },
  { compound: 'hard', psi: { fl: 22, fr: 22, rl: 20, rr: 20 }, wing: 'medium' }
];

export function carSprite(index: number): string {
  return carPaint(index).sprite;
}

export function buildSpawnSlots(track: TrackData): TrackCell[] {
  const byId = new Map<string, TrackCell>();
  for (const cell of track.cells) {
    if (cell.laneIndex === PIT_LANE) continue;
    byId.set(cell.id, cell);
  }

  const spineLane = 1;
  const spineSeq = buildLaneSequence(track.cells, byId, spineLane, {
    startTagPriority: ['START_FINISH']
  });
  const spineLen = spineSeq.length;
  const spineStartIdx = spineSeq.findIndex((c) => (c.tags ?? []).includes('START_FINISH'));
  const spineStart = spineStartIdx >= 0 ? spineStartIdx : 0;

  const lanePickByForwardIndex = new Map<number, Map<number, TrackCell>>();
  for (const lane of MAIN_LANES) {
    const seq = buildLaneSequence(track.cells, byId, lane, {
      startTagPriority: ['START_FINISH']
    });
    if (seq.length === 0) continue;
    const startIdx = seq.findIndex((c) => (c.tags ?? []).includes('START_FINISH'));
    const start = startIdx >= 0 ? startIdx : 0;
    const picks = new Map<number, TrackCell>();
    for (let offset = 0; offset < seq.length; offset += 1) {
      const idx = (((start - offset) % seq.length) + seq.length) % seq.length;
      const cell = seq[idx];
      if (!cell) continue;
      if (!picks.has(cell.forwardIndex)) {
        picks.set(cell.forwardIndex, cell);
      }
    }
    lanePickByForwardIndex.set(lane, picks);
  }

  const slots: TrackCell[] = [];
  const rowCount = spineLen > 0 ? spineLen : 0;
  for (let row = 0; row < rowCount; row += 1) {
    const spineIdx = (((spineStart - row) % spineLen) + spineLen) % spineLen;
    const spineCell = spineSeq[spineIdx];
    if (!spineCell) continue;
    const targetForwardIndex = spineCell.forwardIndex;
    for (const lane of MAIN_LANES) {
      const picks = lanePickByForwardIndex.get(lane);
      const cell = picks?.get(targetForwardIndex);
      if (cell) slots.push(cell);
    }
  }
  return slots;
}

// `gridOverride[i]` is the grid slot of car i + 1 (as `gridSlots` gives it); without it the seed deals the grid.
export function spawnCars(
  track: TrackData,
  options: SpawnOptions,
  seed = 0,
  gridOverride?: number[]
) {
  const slots = buildSpawnSlots(track);
  const maxSlots = Math.max(1, slots.length);

  const requestedTotal = Math.max(
    1,
    Math.min(options.totalCars ?? (options.humanCount ?? 0) + (options.botCount ?? 0), maxSlots)
  );
  const humanCount = Math.max(0, Math.min(options.humanCount ?? requestedTotal, requestedTotal));
  const botCount = Math.max(
    0,
    Math.min(options.botCount ?? requestedTotal - humanCount, requestedTotal - humanCount)
  );

  const count = Math.max(1, Math.min(requestedTotal, humanCount + botCount, maxSlots));

  const cars: Car[] = [];
  const tokens: Array<{ car: Car; sprite: string }> = [];

  const grid = gridOverride ?? gridSlots(seed, count);
  for (let i = 0; i < count; i += 1) {
    // Car i + 1 starts in grid slot grid[i]; lapCount follows the cell it really occupies.
    const cell = slots[must(grid[i], 'grid slot')];
    if (!cell) continue;
    const setup = must(DEFAULT_SETUPS[i % DEFAULT_SETUPS.length], 'default setup');
    const isBot = i >= humanCount;
    const botIndex = i - humanCount + 1;
    const car: Car = {
      carId: i + 1,
      ownerId: isBot ? `BOT${botIndex}` : `P${i + 1}`,
      isBot,
      cellId: cell.id,
      lapCount: lapCountAtSpawn(cell.forwardIndex),
      tire: 100,
      fuel: 100,
      setup: structuredClone(setup),
      state: 'ACTIVE',
      pitTurnsRemaining: 0,
      pitServiced: false,
      draftTurns: 0,
      slingshots: 0,
      moveCycle: createMoveCycle()
    };
    cars.push(car);
    tokens.push({ car, sprite: carSprite(i) });
  }

  return { cars, tokens };
}
