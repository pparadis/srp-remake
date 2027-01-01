import { describe, expect, it } from 'vitest';
import type { Car } from '../types/car';
import type { TrackCell, TrackData } from '../types/track';
import track from '../../../public/tracks/oval16_3lanes.json';
import { createRaceContext } from '../race/race_engine';
import { computeCarSortKey, getCellForwardIndex, sortCarsByProgress } from './ordering_system';

function makeCell(id: string, forwardIndex: number): TrackCell {
  return {
    id,
    zoneIndex: 1,
    laneIndex: 0,
    forwardIndex,
    pos: { x: 0, y: 0 },
    next: []
  };
}

function makeCar(carId: number, cellId: string, lapCount = 0): Car {
  return {
    carId,
    ownerId: `P${carId}`,
    isBot: false,
    cellId,
    lapCount,
    tire: 100,
    fuel: 100,
    setup: {
      compound: 'soft',
      psi: { fl: 23, fr: 23, rl: 21, rr: 21 },
      wing: 'medium' as const
    },
    state: 'ACTIVE',
    pitTurnsRemaining: 0,
    pitServiced: false,
    moveCycle: { index: 0, spent: [0, 0, 0, 0, 0] }
  };
}

describe('[standings] sortCarsByProgress', () => {
  it('orders by forwardIndex descending (further along the lap is ahead) when lapCount is equal', () => {
    const cellMap = new Map<string, TrackCell>([
      ['A', makeCell('A', 10)],
      ['B', makeCell('B', 12)]
    ]);
    const cars = [makeCar(1, 'A'), makeCar(2, 'B')];
    const ordered = sortCarsByProgress(cars, cellMap);
    expect(ordered[0]?.carId).toBe(2);
    expect(ordered[1]?.carId).toBe(1);
  });

  it('orders by lapCount before forwardIndex', () => {
    const cellMap = new Map<string, TrackCell>([
      ['A', makeCell('A', 2)],
      ['B', makeCell('B', 20)]
    ]);
    const cars = [makeCar(1, 'A', 1), makeCar(2, 'B', 0)];
    const ordered = sortCarsByProgress(cars, cellMap);
    expect(ordered[0]?.carId).toBe(1);
    expect(ordered[1]?.carId).toBe(2);
  });

  it('level cars keep the play order of the round, whatever their car number (#339)', () => {
    const cellMap = new Map<string, TrackCell>([
      ['A', makeCell('A', 7)],
      ['B', makeCell('B', 7)],
      ['C', makeCell('C', 7)]
    ]);
    const cars = [makeCar(1, 'A'), makeCar(2, 'B'), makeCar(3, 'C')];

    const ordered = sortCarsByProgress(cars, cellMap, { turnOrder: [2, 3, 1] });

    expect(ordered.map((c) => c.carId)).toEqual([2, 3, 1]);
  });

  it('prefers cars present in turn order when ties occur', () => {
    const cellMap = new Map<string, TrackCell>([
      ['A', makeCell('A', 7)],
      ['B', makeCell('B', 7)]
    ]);
    const cars = [makeCar(1, 'A'), makeCar(2, 'B')];

    const ordered = sortCarsByProgress(cars, cellMap, { turnOrder: [2] });

    expect(ordered.map((c) => c.carId)).toEqual([2, 1]);
  });

  it('falls back to carId when turn order does not break ties', () => {
    const cellMap = new Map<string, TrackCell>([
      ['A', makeCell('A', 7)],
      ['B', makeCell('B', 7)]
    ]);
    const cars = [makeCar(2, 'A'), makeCar(1, 'B')];
    const ordered = sortCarsByProgress(cars, cellMap, { turnOrder: [] });
    expect(ordered.map((c) => c.carId)).toEqual([1, 2]);
  });

  const grid = new Map<string, TrackCell>([
    ['SF', { ...makeCell('SF', 0), tags: ['START_FINISH'] }],
    ['B27', makeCell('B27', 27)],
    ['B26', makeCell('B26', 26)],
    ['C05', makeCell('C05', 5)]
  ]);

  it('ranks the front row ahead of cars behind the line at the start (lapCount -1)', () => {
    const cars = [makeCar(1, 'SF', 0), makeCar(2, 'B26', -1), makeCar(3, 'B27', -1)];
    const ordered = sortCarsByProgress(cars, grid, { turnOrder: [1, 2, 3] });
    expect(ordered.map((c) => c.carId)).toEqual([1, 3, 2]);
  });

  it('keeps ranking sensible across the line: a car 5 cells into lap 1 leads one just over the line', () => {
    // car 3 started at 27 and crossed the line (silent, -1 -> 0) to fwd 0; car 1 is 5 cells in.
    const cars = [makeCar(3, 'SF', 0), makeCar(1, 'C05', 0), makeCar(2, 'B26', -1)];
    const ordered = sortCarsByProgress(cars, grid, { turnOrder: [1, 2, 3] });
    expect(ordered.map((c) => c.carId)).toEqual([1, 3, 2]);
  });

  it('a completed lap beats any position in the previous lap', () => {
    const cars = [makeCar(1, 'C05', 0), makeCar(2, 'SF', 1)];
    expect(sortCarsByProgress(cars, grid).map((c) => c.carId)).toEqual([2, 1]);
  });
});

describe('orderingSystem helpers', () => {
  it('returns -1 when a cell id is missing', () => {
    const cellMap = new Map<string, TrackCell>();
    expect(getCellForwardIndex('missing', cellMap)).toBe(-1);
  });

  it('uses progressMap when provided and defaults lapCount to 0', () => {
    const cellMap = new Map<string, TrackCell>([['A', makeCell('A', 9)]]);
    const progressMap = new Map<string, number>([['A', 2.5]]);
    const car = makeCar(7, 'A');
    delete car.lapCount;
    const key = computeCarSortKey(car, cellMap, progressMap);
    expect(key.progressIndex).toBe(2.5);
    expect(key.lapCount).toBe(0);
  });
});

// Pit cells have their own forwardIndex scale; ranking maps them to the lane-1 cell beside them: PIT_07 stands before the
// line, PIT_08 on it.
describe('[standings] sortCarsByProgress with pit-lane cars on the real track', () => {
  const ctx = createRaceContext(track as unknown as TrackData);
  const order = (...cars: Car[]) => sortCarsByProgress(cars, ctx.cellMap).map((c) => c.carId);

  it('maps pit cells to the lane-1 position beside them', () => {
    expect(getCellForwardIndex('PIT_07', ctx.cellMap)).toBe(27);
    expect(getCellForwardIndex('PIT_08', ctx.cellMap)).toBe(0);
    expect(getCellForwardIndex('PIT_09', ctx.cellMap)).toBe(1);
    expect(getCellForwardIndex('Z14_L1_00', ctx.cellMap)).toBe(13);
  });

  it('a car in the pit lane that has not crossed the line ranks behind one just past the line', () => {
    expect(order(makeCar(1, 'PIT_07', 1), makeCar(2, 'Z01_L1_00', 2))).toEqual([2, 1]);
    // even against a car that crossed in the same lap at the line
    expect(
      order(makeCar(1, 'PIT_07', 1), makeCar(2, 'Z01_L2_00', 2), makeCar(3, 'Z27_L1_00', 1))
    ).toEqual([2, 1, 3]);
  });

  it('a car that crossed the line in the pit lane ranks like one that crossed on track', () => {
    expect(order(makeCar(1, 'Z01_L1_00', 2), makeCar(2, 'PIT_08', 2))).toEqual([1, 2]);
    expect(order(makeCar(1, 'PIT_08', 2), makeCar(2, 'Z28_L1_00', 1))).toEqual([1, 2]);
    expect(order(makeCar(1, 'PIT_09', 2), makeCar(2, 'Z01_L1_00', 2))).toEqual([1, 2]);
    expect(order(makeCar(1, 'PIT_09', 2), makeCar(2, 'Z03_L1_00', 2))).toEqual([2, 1]);
  });
});

describe('[standings] sortCarsByProgress by lap position (#114)', () => {
  const ctx = createRaceContext(track as unknown as TrackData);
  const order = (...cars: Car[]) =>
    sortCarsByProgress(cars, ctx.cellMap, { trackIndex: ctx.trackIndex }).map((c) => c.carId);

  it('ranks neighbours of an outer lane, which share a forwardIndex', () => {
    // Z12_L3 and Z13_L3 are both forwardIndex 10: by forwardIndex the car ids would decide
    expect(order(makeCar(1, 'Z12_L3_00'), makeCar(2, 'Z13_L3_00'))).toEqual([2, 1]);
    expect(order(makeCar(1, 'Z13_L3_00'), makeCar(2, 'Z12_L3_00'))).toEqual([1, 2]);
  });

  it('ranks cars of two lanes by where they are on the lap', () => {
    // Z07_L3 (forwardIndex 5) is a cell ahead of Z06_L2 (also 5)
    expect(order(makeCar(1, 'Z06_L2_00'), makeCar(2, 'Z07_L3_00'))).toEqual([2, 1]);
    // side by side on a straight: level, the turn order or car id decides as before
    expect(order(makeCar(1, 'Z03_L3_00'), makeCar(2, 'Z03_L1_00'))).toEqual([1, 2]);
  });

  it('ranks the pit lane by where the car stands beside the track, and laps first', () => {
    expect(order(makeCar(1, 'PIT_07', 1), makeCar(2, 'Z01_L1_00', 2))).toEqual([2, 1]);
    // PIT_08 is the first pit cell past the line, a little ahead of Z01_L1 on it
    expect(order(makeCar(1, 'Z01_L1_00', 2), makeCar(2, 'PIT_08', 2))).toEqual([2, 1]);
    expect(order(makeCar(1, 'PIT_09', 2), makeCar(2, 'PIT_10', 2))).toEqual([2, 1]); // one lane-1 zone, two places
    expect(order(makeCar(1, 'PIT_09', 2), makeCar(2, 'Z03_L1_00', 2))).toEqual([2, 1]);
    expect(order(makeCar(1, 'Z02_L3_00', 3), makeCar(2, 'Z30_L3_00', 2))).toEqual([1, 2]);
  });

  it('without the track index it still ranks by forwardIndex (callers that have none)', () => {
    expect(
      sortCarsByProgress([makeCar(1, 'Z12_L3_00'), makeCar(2, 'Z13_L3_00')], ctx.cellMap).map(
        (c) => c.carId
      )
    ).toEqual([1, 2]);
  });
});
