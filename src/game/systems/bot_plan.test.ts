import { describe, expect, it } from 'vitest';
import track from '../../../public/tracks/oval16_3lanes.json';
import bigOval from '../../../public/tracks/oval32_3lanes.json';
import { createRaceContext } from '../race/race_engine';
import { resourcesOf } from './resource_system';
import { resources } from './test_resources';
import type { Car, CarSetup } from '../types/car';
import type { TrackData } from '../types/track';
import {
  bestSetup as bestSetupFor,
  buildPlanContext,
  cellsToFeeder,
  cellsToFlag,
  cellsUntilEmpty,
  cycleSizes,
  driveOn,
  fastestPace,
  forwardGain,
  isFinalLap,
  pitSetupFor,
  progressOf,
  projectedMoves,
  resourceWeights,
  servicedCar,
  stopIsDue,
  sustainablePace,
  tireStretch,
  turnsLeft,
  wearPerCell as wearPerCellFor
} from './bot_plan';

const ctx = createRaceContext(track as unknown as TrackData);
const cell = (id: string) => ctx.cellMap.get(id)!;
const plan = (laps: number) => buildPlanContext(ctx.trackIndex, laps, resources);
const bestSetup = (cells: number) => bestSetupFor(cells, plan(5));
const wearPerCell = (setup: CarSetup) => wearPerCellFor(setup, resources);

function car(overrides: Partial<Car> = {}): Car {
  return {
    carId: 1,
    ownerId: 'BOT1',
    isBot: true,
    cellId: 'Z01_L1_00',
    lapCount: 0,
    tire: 100,
    fuel: 100,
    setup: { compound: 'soft', psi: { fl: 23, fr: 23, rl: 21, rr: 21 }, wing: 'medium' as const },
    state: 'ACTIVE',
    pitTurnsRemaining: 0,
    pitServiced: false,
    moveCycle: { index: 0, spent: [0, 0, 0, 0, 0] },
    ...overrides
  };
}

describe('plan context', () => {
  it('finds the one lane-1 cell a stop can start from', () => {
    expect(plan(5)).toMatchObject({ raceLaps: 5, spineLen: 28, feederFwd: 19 });
    expect(cellsToFeeder(cell('Z12_L1_00'), plan(5))).toBe(8);
    expect(cellsToFeeder(cell('Z20_L1_00'), plan(5))).toBe(0);
    expect(cellsToFeeder(cell('Z21_L1_00'), plan(5))).toBe(27);
  });

  it('knows the final lap', () => {
    expect(isFinalLap(car({ lapCount: 3 }), plan(5))).toBe(false);
    expect(isFinalLap(car({ lapCount: 4 }), plan(5))).toBe(true);
  });
});

describe('wear and ideal setup', () => {
  it('Low wing wears more than Medium and High wear less, on tires and fuel', () => {
    const at = (wing: 'low' | 'medium' | 'high') => wearPerCell({ ...car().setup, wing });
    expect(at('low').tire).toBeGreaterThan(at('medium').tire);
    expect(at('low').fuel).toBeGreaterThan(at('medium').fuel);
    expect(at('high').tire).toBeLessThan(at('medium').tire);
    expect(at('high').fuel).toBeLessThan(at('medium').fuel);
  });

  it('the soft compound wears tires faster than hard', () => {
    const at = (compound: 'hard' | 'soft') => wearPerCell({ ...car().setup, compound });
    expect(at('soft').tire).toBeGreaterThan(at('hard').tire);
  });
});

describe('forwardGain', () => {
  it('counts forwardIndex, not cells, on main lanes', () => {
    // Z10_L3 is 9 cells past Z01_L3 but only 8 forwardIndex ahead.
    expect(forwardGain(cell('Z01_L3_00'), cell('Z10_L3_00'), 9, plan(5))).toBe(8);
    expect(forwardGain(cell('Z01_L1_00'), cell('Z10_L1_00'), 9, plan(5))).toBe(9);
  });
  it('wraps around the line and falls back to distance in the pit lane or without a plan', () => {
    expect(forwardGain(cell('Z27_L1_00'), cell('Z03_L1_00'), 4, plan(5))).toBe(4);
    expect(forwardGain(cell('Z20_L1_00'), cell('PIT_00'), 1, plan(5))).toBe(1);
    expect(forwardGain(cell('Z01_L3_00'), cell('Z10_L3_00'), 9, undefined)).toBe(9);
  });
});

describe('stop planning', () => {
  it('is not due in a race the tires and tank can finish', () => {
    expect(stopIsDue(car({ cellId: 'Z20_L1_00', lapCount: 1 }), cell('Z20_L1_00'), plan(5))).toBe(
      false
    );
  });
  it('is not due when the stop would cost more than the crawl it saves', () => {
    // 6 laps on soft tires: a short crawl at the end is cheaper than the stop.
    const worn = car({ cellId: 'Z20_L1_00', lapCount: 4, tire: 5, fuel: 30 });
    expect(stopIsDue(worn, cell('Z20_L1_00'), plan(6))).toBe(false);
  });
  it('is due on the last pass that still beats crawling, never on the final lap or once serviced', () => {
    const worn = car({ cellId: 'Z20_L1_00', lapCount: 4, tire: 5, fuel: 20 });
    expect(stopIsDue(worn, cell('Z20_L1_00'), plan(12))).toBe(true);
    expect(stopIsDue({ ...worn, lapCount: 11 }, cell('Z20_L1_00'), plan(12))).toBe(false);
    expect(stopIsDue({ ...worn, pitServiced: true }, cell('Z20_L1_00'), plan(12))).toBe(false);
    // plenty left for another lap: wait for a later pass
    expect(stopIsDue({ ...worn, tire: 60, fuel: 60 }, cell('Z20_L1_00'), plan(12))).toBe(false);
  });
});

describe('resource weights', () => {
  it('are 1 when the resource lasts to the flag and worth the cells it saves when it does not', () => {
    const fresh = resourceWeights(car(), cell('Z01_L1_00'), plan(2));
    expect(fresh).toEqual({ tire: 1, fuel: 1 });
    // 5 laps to go and no stop left: the one that runs short counts, the other does not
    const short = (over: Partial<Car>) =>
      resourceWeights(car({ lapCount: 3, pitServiced: true, ...over }), cell('Z01_L1_00'), plan(8));
    expect(short({ tire: 60, fuel: 100 }).tire).toBeGreaterThan(5);
    expect(short({ tire: 100, fuel: 25 }).fuel).toBeGreaterThan(5);
    expect(short({ tire: 100, fuel: 25 }).tire).toBe(1);
  });
});

describe('progress of a car in the pit lane', () => {
  const at = (id: string, lapCount: number) =>
    progressOf(car({ cellId: id, lapCount }), cell(id), plan(5));

  it('equals the progress of the lane-1 cell beside it', () => {
    expect(at('PIT_08', 2)).toBe(at('Z01_L1_00', 2));
    expect(at('BOX_04', 2)).toBe(at('Z01_L1_00', 2)); // beside PIT_08
    expect(at('PIT_10', 2)).toBe(at('Z03_L1_00', 2));
  });

  it('never goes back along the lane, and the lap is credited at the line', () => {
    const lane = [...ctx.cellMap.values()]
      .filter((c) => c.laneIndex === 0 && c.box === undefined)
      .sort((a, b) => a.forwardIndex - b.forwardIndex);
    const line = cell('PIT_08').forwardIndex;
    const along = lane.map((c) => at(c.id, c.forwardIndex < line ? 1 : 2));
    along.slice(1).forEach((p, i) => expect(p).toBeGreaterThanOrEqual(along[i]!));
    expect(at('Z14_L1_00', 2)).toBeGreaterThan(at('PIT_21', 2));
  });
});

describe('bestSetup', () => {
  const lengths = Array.from({ length: 24 }, (_item, i) => (i + 1) * 28);

  it('picks Low wing, High wing and Medium wing for some race length each', () => {
    const wings = new Set(lengths.map((cells) => bestSetup(cells).wing));
    expect(wings).toEqual(new Set(['low', 'medium', 'high']));
  });

  it('has no setup that is best at every length', () => {
    const keys = new Set(
      lengths.map((cells) => `${bestSetup(cells).compound}/${bestSetup(cells).wing}`)
    );
    expect(keys.size).toBeGreaterThan(2);
  });
});

// The plan counts the middle lane's tire, and a lane asks for its own (#268).
describe('wear plan by lane', () => {
  const medium: CarSetup = {
    compound: 'medium',
    psi: { fl: 32, fr: 32, rl: 32, rr: 32 },
    wing: 'medium'
  };

  it('plans the tire at the middle lane per cell of progress, and fuel at the rate of a cell', () => {
    const { tireRate, fuelRate } = resources.wearRates(medium);
    const planned = wearPerCell(medium);
    expect(planned.tire / tireRate).toBeCloseTo(51.55 / 28, 2); // a lap of lane 2 with its bends, for 28 of progress
    expect(planned.fuel).toBeCloseTo(fuelRate, 5);
  });

  it('a lane asks for its own wear: the outside saves tire and burns fuel by its length', () => {
    const inner = wearPerCellFor(medium, resources, 'inner');
    const outer = wearPerCellFor(medium, resources, 'outer');
    expect(outer.tire).toBeLessThan(inner.tire);
    expect(outer.fuel / inner.fuel).toBeCloseTo(32 / 28, 5);
  });
});

// The box of a car can be past the start line, which its lap count has not seen yet: on the big oval cars 1 to 3 chose
// their stop's setup for a lap too many (#297).
describe('the setup of a stop', () => {
  it.each([
    ['oval16_3lanes', track],
    ['oval32_3lanes', bigOval]
  ])('is the same from every pit cell, before and after the start line, on %s', (_name, data) => {
    const pits = createRaceContext(data as unknown as TrackData);
    const rules = resourcesOf({ raceLaps: 12 }, pits.trackIndex);
    const p = buildPlanContext(pits.trackIndex, 12, rules);
    const fwd = (id: string) => pits.cellMap.get(id)!.forwardIndex;
    const line = data.cells.find((c) => c.tags?.includes('PIT_LINE'))!.forwardIndex;
    const exit = data.cells.find((c) => c.tags?.includes('PIT_EXIT'))!.id;
    // from the exit to the flag, after 7 laps and the one the pit lane adds
    const toFlag = 4 * p.spineLen - p.exitFwd;
    for (const { id } of data.cells.filter((c) => c.laneIndex === 0 && fwd(c.id) <= fwd(exit))) {
      const stopping = car({ cellId: id, lapCount: fwd(id) < line ? 7 : 8, tire: 10, fuel: 10 });
      expect(pitSetupFor(stopping, pits.cellMap, p), id).toEqual(bestSetupFor(toFlag, p, 10));
    }
  });
});

// The tires wear in the bends (#297): the plan knows where in the lap that is.
describe('bends in the plan', () => {
  it('a lap is as long for the tires as for the fuel, a bend longer and a straight shorter than it looks', () => {
    const p = plan(5);
    const from = cell('Z01_L1_00');
    expect(tireStretch(from, cell('Z06_L1_00'), p)).toBeLessThan(5);
    expect(tireStretch(cell('Z06_L1_00'), cell('Z14_L1_00'), p)).toBeGreaterThan(8);
    const half = tireStretch(from, cell('Z15_L1_00'), p);
    expect(half + tireStretch(cell('Z15_L1_00'), from, p)).toBeCloseTo(28, 5);
  });

  it('the last move counts for the part it needs, so a slower setup does not tie with a faster one', () => {
    const medium = (fuelLoad: number): CarSetup => ({
      ...car().setup,
      compound: 'medium',
      fuelLoad
    });
    const moves = projectedMoves(medium(60), 100, plan(5));
    expect(moves % 1).toBeGreaterThan(0);
    expect(moves).toBeLessThan(projectedMoves(medium(60), 104, plan(5)));
  });

  it('a race setup keeps 5% of fuel in hand, so that a detour does not end in a crawl', () => {
    for (const laps of [5, 6, 7, 8]) {
      const setup = bestSetup(laps * 28);
      const range = cellsUntilEmpty({ tire: 1000, fuel: setup.fuelLoad ?? 100, setup }, resources);
      expect(range / (laps * 28), `${laps} laps`).toBeGreaterThanOrEqual(1.05);
    }
  });

  it('the turns to the flag count the bends still to come', () => {
    const last = (tire: number) => car({ lapCount: 4, tire, fuel: 60 });
    const flat = (tire: number, cells: number) => driveOn(last(tire), cells, resources);
    // from Z22 nearly all of the way is a bend: slower than on an even lap
    expect(turnsLeft(last(11), cell('Z22_L1_00'), plan(5)).never).toBeGreaterThan(flat(11, 7));
  });

  it('the pace counts the bends still to come', () => {
    const p = plan(5);
    const even = { ...p, tireLap: p.tireLap.map((_wear, fwd) => fwd) }; // the same wear, spread over the lap
    const pace = (tire: number, id: string, on: typeof p) =>
      sustainablePace(car({ lapCount: 1, tire, fuel: 40, pitServiced: true }), cell(id), on);
    expect([pace(88, 'Z05_L1_00', p), pace(88, 'Z05_L1_00', even)]).toEqual([9, 8]);
    expect([pace(87, 'Z12_L1_00', p), pace(87, 'Z12_L1_00', even)]).toEqual([8, 9]);
  });

  it('a pass early will do in a full field, where the last pass has a queue, and not for a car alone', () => {
    const worn = car({
      lapCount: 3,
      tire: 30,
      fuel: 60,
      setup: { compound: 'medium', psi: { fl: 32, fr: 32, rl: 32, rr: 32 }, wing: 'high' }
    });
    const start = cell('Z12_L1_00');
    const field = Array.from({ length: 10 }, (_item, i) => ({ fwd: i, lane: 2 }));
    expect(stopIsDue(worn, start, plan(10))).toBe(false);
    expect(stopIsDue(worn, start, { ...plan(10), rivals: field }, true)).toBe(true);
    expect(stopIsDue(worn, start, plan(10), true)).toBe(false);
  });
});

// The pace plan, the setup search over the fuel load, the stop that tops up (#148).
describe('pace plan', () => {
  const mediumCar = (over: Partial<Car> = {}) =>
    car({
      setup: { compound: 'medium', psi: { fl: 32, fr: 32, rl: 32, rr: 32 }, wing: 'medium' },
      ...over
    });

  it('spends a cycle budget in even moves, the larger first', () => {
    expect(cycleSizes(36)).toEqual([8, 7, 7, 7, 7]);
    expect(cycleSizes(39)).toEqual([8, 8, 8, 8, 7]);
    expect(cycleSizes(42)).toEqual([9, 9, 8, 8, 8]);
  });

  const softCar = (over: Partial<Car> = {}) =>
    car({
      setup: { compound: 'soft', psi: { fl: 32, fr: 32, rl: 32, rr: 32 }, wing: 'medium' },
      ...over
    });

  const sizeFor = (who: Car, cells: number) => fastestPace(who, cells, resources).size;

  it('plays the size that gets it to the flag first: a 9 with the tank for it, an 8 when it is short', () => {
    expect(sizeFor(softCar(), 30)).toBe(9);
    expect(sizeFor(softCar({ fuel: 60 }), 112)).toBe(9);
    expect(sizeFor(softCar({ fuel: 45 }), 112)).toBe(8);
    const half = mediumCar({ tire: 60, fuel: 60 });
    expect(sizeFor(half, 70)).toBe(8);
    expect(sizeFor(half, 35)).toBe(8);
  });

  it('runs flat out to a stop it can still take, and saves what is left when there is none', () => {
    const short = softCar({ fuel: 45, lapCount: 5 });
    const start = cell('Z01_L1_00');
    expect(sustainablePace(short, start, plan(12))).toBe(9);
    // on the final lap, or after the stop, there is no stop to run to
    expect(sustainablePace({ ...short, lapCount: 1, pitServiced: true }, start, plan(5))).toBe(8);
  });

  it('a driver that counts on running low keeps less in hand, one that saves keeps more', () => {
    const tight = mediumCar({ tire: 80, fuel: 80 });
    const turns = (reserve: number) => fastestPace(tight, 130, resources, 130, reserve).turns;
    expect(turns(-0.2)).toBeLessThan(turns(0));
    expect(turns(0.3)).toBeGreaterThan(turns(0));
  });

  it('searches the fuel load: a lighter tank than a full one for a short race, and never below 40', () => {
    const sprint = bestSetup(28);
    expect(sprint.fuelLoad).toBeGreaterThanOrEqual(40);
    expect(sprint.fuelLoad).toBeLessThan(100);
    const full = bestSetup(5 * 28);
    expect(full.fuelLoad! % 5).toBe(0);
    expect(resources.isValidSetup(full)).toBe(true);
  });

  it('a stop tops the tank up to the load and never takes fuel away', () => {
    const setup = { ...mediumCar().setup, fuelLoad: 60 };
    expect(servicedCar(mediumCar({ tire: 10, fuel: 20 }), setup, resources)).toMatchObject({
      tire: 100,
      fuel: 60
    });
    expect(servicedCar(mediumCar({ tire: 10, fuel: 90 }), setup, resources)).toMatchObject({
      tire: 100,
      fuel: 90
    });
  });
});

// The worn tires in the plan (#283): a car slows down at every mark, so a stint on them is slow before it is empty.
describe('worn tires in the plan', () => {
  const soft: CarSetup = {
    compound: 'soft',
    psi: { fl: 32, fr: 32, rl: 32, rr: 32 },
    wing: 'medium',
    fuelLoad: 100
  };
  const turns = (tire: number, cells: number) =>
    driveOn({ tire, fuel: 100, setup: soft }, cells, resources);

  it('[worn-tires] a stretch takes more turns the more marks it crosses', () => {
    const cells = 14;
    const slower = [60, 24, 16, 9, 0].map((tire) => turns(tire, cells));
    slower.slice(1).forEach((t, i) => expect(t).toBeGreaterThan(slower[i]!));
    // empty is the crawl of 4 cells a turn, as before
    expect(turns(0, cells)).toBeCloseTo(cells / 4, 5);
    // above 25% all the way nothing changes: 42 points in 5 moves (39 with a tank of more than 70%)
    expect(driveOn({ tire: 100, fuel: 60, setup: soft }, cells, resources)).toBeCloseTo(
      cells / 8.4,
      5
    );
  });

  it('a car on worn tires is further from the flag than one on fresh tires in the same place', () => {
    const at = cell('Z01_L1_00');
    const toFlag = (tire: number) => cellsToFlag(car({ lapCount: 4, tire, fuel: 60 }), at, plan(5));
    expect(toFlag(20)).toBeGreaterThan(toFlag(100) + 2);
    expect(toFlag(5)).toBeGreaterThan(toFlag(20) + 5);
  });

  it('counts a stop only where one can still be made', () => {
    const at = cell('Z12_L1_00');
    const worn = car({ lapCount: 4, tire: 12, fuel: 60 });
    const left = turnsLeft(worn, at, plan(12));
    expect(Math.min(left.now, left.later)).toBeLessThan(left.never);
    expect(turnsLeft({ ...worn, lapCount: 11 }, at, plan(12)).now).toBe(Infinity);
    expect(turnsLeft({ ...worn, pitServiced: true }, at, plan(12)).now).toBe(Infinity);
  });
});
