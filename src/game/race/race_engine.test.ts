import { describe, expect, it } from 'vitest';
import track from '../../../public/tracks/oval16_3lanes.json';
import type { CarSetup } from '../types/car';
import type { TrackData } from '../types/track';
import {
  applyAction,
  computeTargets,
  createRace,
  createRaceContext,
  decideBotAction,
  getActiveCar,
  type RaceSeat,
  type RaceState
} from './race_engine';
import { setActiveCar } from './sandbox';
import { resources } from '../systems/test_resources';
import { rankPosition } from '../systems/track_index';
import type { BotLevel, Car } from '../types/car';

const { isValidSetup } = resources;

const ctx = createRaceContext(track as unknown as TrackData);
const SEATS: RaceSeat[] = [
  { isBot: false, ownerId: 'P1' },
  { isBot: true, ownerId: 'BOT2' },
  { isBot: false, ownerId: 'P3' }
];
const SETUP: CarSetup = {
  compound: 'hard',
  psi: { fl: 22, fr: 22, rl: 20, rr: 20 },
  wing: 'medium' as const
};

// The plain setup (hard, Medium wing: a cycle budget of 40). createRace gives bots a setup for the distance; the
// rules tests below want the same budget on every car, and the grid-setup tests pick their own.
function newRace(laps = 5, seats = SEATS): RaceState {
  const state = createRace(ctx, seats, laps, 0);
  for (const car of state.cars) Object.assign(car.setup, { compound: 'hard', wing: 'medium' });
  return state;
}

function firstTarget(state: RaceState): string {
  const [first] = Array.from(computeTargets(ctx, state, getActiveCar(state)).keys()).sort();
  if (!first) throw new Error('no targets');
  return first;
}

// Put the active car (car 1) in the pit lane, on the cell its own box is entered from.
function parkActiveCarBeforePitBox(state: RaceState) {
  getActiveCar(state).cellId = 'PIT_04';
}

describe('createRace', () => {
  it('applies seat ownership and bot flags to spawned cars', () => {
    const state = newRace();
    expect(state.cars.map((c) => [c.carId, c.ownerId, c.isBot])).toEqual([
      [1, 'P1', false],
      [2, 'BOT2', true],
      [3, 'P3', false]
    ]);
    expect(state.winnerCarId).toBeNull();
    expect(getActiveCar(state).carId).toBe(1);
  });

  it('gives bot seats their level (normal by default) and leaves humans without one', () => {
    const state = newRace(5, [
      { isBot: true, ownerId: 'BOT1', botLevel: 'hard' },
      { isBot: true, ownerId: 'BOT2' },
      { isBot: false, ownerId: 'P3', botLevel: 'easy' }
    ]);
    expect(state.cars.map((c) => c.botLevel)).toEqual(['hard', 'normal', undefined]);
  });

  it('[race-size] rejects more seats than the track has spawn slots', () => {
    const seats = Array.from({ length: 200 }, (_slot, i) => ({ isBot: true, ownerId: `BOT${i}` }));
    expect(() => createRace(ctx, seats, 3)).toThrow(/room for/);
  });
});

describe('applyAction: move', () => {
  it('moves the car, spends tire/fuel and budget, and passes the turn', () => {
    const state = newRace();
    const car = getActiveCar(state);
    const { tire, fuel } = car;
    const target = firstTarget(state);
    const info = computeTargets(ctx, state, car).get(target)!;

    const result = applyAction(ctx, state, { type: 'move', targetCellId: target });

    expect(result.ok).toBe(true);
    expect(car.cellId).toBe(target);
    expect(car.tire).toBe(tire - info.tireCost);
    expect(car.fuel).toBe(fuel - info.fuelCost);
    expect(car.moveCycle.spent[0]).toBeGreaterThan(0);
    expect(getActiveCar(state).carId).toBe(2);
  });

  it('rejects an unreachable cell and leaves the state untouched', () => {
    const state = newRace();
    const before = structuredClone(state);

    expect(applyAction(ctx, state, { type: 'move', targetCellId: 'Z16_L3_00' })).toEqual({
      ok: false,
      reason: 'invalid_target'
    });
    expect(applyAction(ctx, state, { type: 'move', targetCellId: 'nope' })).toEqual({
      ok: false,
      reason: 'invalid_target'
    });
    expect(state).toEqual(before);
  });

  it('rejects a plain move onto a pit box', () => {
    const state = newRace();
    parkActiveCarBeforePitBox(state);
    const before = structuredClone(state);

    expect(applyAction(ctx, state, { type: 'move', targetCellId: 'BOX_01' })).toEqual({
      ok: false,
      reason: 'use_pit_action'
    });
    expect(state).toEqual(before);
  });
});

describe('applyAction: pit [pit-stop]', () => {
  it('applies setup, refills, and makes the car lose its next turn', () => {
    const state = newRace(5, [
      { isBot: false, ownerId: 'P1' },
      { isBot: false, ownerId: 'P2' }
    ]);
    const car = getActiveCar(state);
    car.tire = 30;
    car.fuel = 20;
    parkActiveCarBeforePitBox(state);

    const result = applyAction(ctx, state, {
      type: 'pit',
      targetCellId: 'BOX_01',
      setup: SETUP
    });

    expect(result.ok).toBe(true);
    expect(car).toMatchObject({
      cellId: 'BOX_01',
      tire: 100,
      fuel: 100,
      pitServiced: true,
      state: 'PITTING'
    });
    expect(car.setup).toEqual(SETUP);
    expect(car.setup).not.toBe(SETUP);
    expect(getActiveCar(state).carId).toBe(2);

    // Car 2 moves, then car 1 serves its penalty and car 2 plays again.
    const second = applyAction(ctx, state, { type: 'move', targetCellId: firstTarget(state) });
    expect(getActiveCar(state).carId).toBe(2);
    expect(car.state).toBe('ACTIVE');
    expect(second.ok).toBe(true);
  });

  it('rejects a pit action that is not on a pit box, or with an invalid setup', () => {
    const state = newRace();
    const target = firstTarget(state);
    expect(applyAction(ctx, state, { type: 'pit', targetCellId: target, setup: SETUP })).toEqual({
      ok: false,
      reason: 'not_pit_box'
    });

    parkActiveCarBeforePitBox(state);
    const bad = { ...SETUP, psi: { ...SETUP.psi, fl: 99 } };
    expect(applyAction(ctx, state, { type: 'pit', targetCellId: 'BOX_01', setup: bad })).toEqual({
      ok: false,
      reason: 'invalid_setup'
    });
    expect(getActiveCar(state).carId).toBe(1);
  });

  it('validates setup limits', () => {
    expect(isValidSetup(SETUP)).toBe(true);
    expect(isValidSetup({ ...SETUP, compound: 'wet' as never })).toBe(false);
    expect(isValidSetup({ ...SETUP, wing: 'huge' as never })).toBe(false);
    expect(isValidSetup({ ...SETUP, wing: 'high' })).toBe(true);
    expect(isValidSetup({ ...SETUP, psi: { ...SETUP.psi, rr: 14 } })).toBe(false);
  });
});

describe('applyAction: skip [skip-only-when-stuck]', () => {
  it('refuses a skip while moves are available', () => {
    const state = newRace();
    expect(applyAction(ctx, state, { type: 'skip' })).toEqual({
      ok: false,
      reason: 'moves_available'
    });
    expect(getActiveCar(state).carId).toBe(1);
  });

  it('allows a skip when the car has no moves left', () => {
    const state = newRace();
    const car = getActiveCar(state);
    car.moveCycle.spent = [40, 0, 0, 0, 0];
    car.moveCycle.index = 1;

    const result = applyAction(ctx, state, { type: 'skip' });

    expect(result.ok).toBe(true);
    expect(getActiveCar(state).carId).toBe(2);
  });
});

// The last inside cell before the pit entry, blocked ahead: a push past the car costs 2 points or more and 7% tire, the entry 1 point.
describe('a blocked car before the pit entry (#338) [skip-only-when-stuck] [pit-entry]', () => {
  function blockedAtEntry(pointsLeft: number) {
    const state = newRace(5, [
      { isBot: false, ownerId: 'P1' },
      { isBot: false, ownerId: 'P2' },
      { isBot: false, ownerId: 'P3' }
    ]);
    ['Z20_L1_00', 'Z21_L1_00', 'Z22_L2_00'].forEach((id, i) => {
      state.cars[i]!.cellId = id;
    });
    const car = getActiveCar(state);
    car.moveCycle.spent = [resources.cycleBudget(car) - pointsLeft, 0, 0, 0, 0];
    car.moveCycle.index = 1;
    return { state, car };
  }

  it.each([
    [1, []],
    [3, ['Z22_L1_00', 'Z23_L1_00']]
  ])('with %i points it may skip, and stays on the track', (points, pushes) => {
    const { state, car } = blockedAtEntry(points);
    expect([...computeTargets(ctx, state, car).keys()].sort()).toEqual(['PIT_00', ...pushes]);
    expect(applyAction(ctx, state, { type: 'skip' })).toMatchObject({ ok: true, moveSpend: 0 });
    expect(car.cellId).toBe('Z20_L1_00');
    expect(getActiveCar(state).carId).toBe(2);
  });

  it('may still choose the pit entry, and then has to go on through the pit lane', () => {
    const { state, car } = blockedAtEntry(3);
    expect(applyAction(ctx, state, { type: 'move', targetCellId: 'PIT_00' }).ok).toBe(true);
    state.turn.index = state.turn.order.indexOf(car.carId);
    expect(applyAction(ctx, state, { type: 'skip' })).toEqual({
      ok: false,
      reason: 'moves_available'
    });
  });

  it('with a normal move on the track it may not skip', () => {
    const { state } = blockedAtEntry(3);
    state.cars[1]!.cellId = 'Z22_L1_00'; // one free cell ahead
    expect(applyAction(ctx, state, { type: 'skip' })).toEqual({
      ok: false,
      reason: 'moves_available'
    });
  });
});

describe('[finish] laps and winning', () => {
  it('counts a lap on forwardIndex wrap, ends the race at raceLaps, then rejects actions', () => {
    const state = newRace(1);
    const car = getActiveCar(state);
    // Last forwardIndex cell of lane 1; the next move crosses the start/finish line.
    const lane1 = (track as unknown as TrackData).cells.filter((c) => c.laneIndex === 1);
    const last = lane1.reduce((a, b) => (b.forwardIndex > a.forwardIndex ? b : a));
    car.cellId = last.id;

    const result = applyAction(ctx, state, { type: 'move', targetCellId: firstTarget(state) });

    expect(car.lapCount).toBe(1);
    expect(state.winnerCarId).toBe(1);
    expect(getActiveCar(state).carId).toBe(1);
    expect(result.ok).toBe(true);
    expect(applyAction(ctx, state, { type: 'skip' })).toEqual({
      ok: false,
      reason: 'race_finished'
    });
  });
});

describe('laps from a staggered grid [lap-counting]', () => {
  const four: RaceSeat[] = [
    { isBot: false, ownerId: 'P1' },
    { isBot: false, ownerId: 'P2' },
    { isBot: false, ownerId: 'P3' },
    { isBot: false, ownerId: 'P4' }
  ];
  // A move by the active car that ends past the start line (forwardIndex wraps).
  const crossingTarget = (state: RaceState) => {
    const car = getActiveCar(state);
    const from = ctx.cellMap.get(car.cellId)!;
    const hit = [...computeTargets(ctx, state, car).keys()].find(
      (id) => ctx.cellMap.get(id)!.forwardIndex < from.forwardIndex
    );
    if (!hit) throw new Error('no crossing target');
    return hit;
  };

  it('starts the front row at 0 laps done and the row behind the line at -1', () => {
    expect(newRace(5, four).cars.map((c) => c.lapCount)).toEqual([0, 0, 0, -1]);
  });

  it('the first crossing of a rear-grid car only starts lap 1: no lap, no win, even in a 1-lap race', () => {
    const state = newRace(1, four);
    state.turn.index = 3;
    const car = getActiveCar(state);
    expect(car.carId).toBe(4);
    const result = applyAction(ctx, state, { type: 'move', targetCellId: crossingTarget(state) });
    expect(result.ok).toBe(true);
    expect(car.lapCount).toBe(0);
    expect(state.winnerCarId).toBeNull();
  });

  it('a 1-lap race is won by the first car to cross the line after starting on it', () => {
    const state = newRace(1, four);
    const [pole] = state.cars;
    pole!.cellId = [...ctx.cellMap.values()].find(
      (c) => c.laneIndex === 1 && c.forwardIndex === 27
    )!.id;
    const result = applyAction(ctx, state, { type: 'move', targetCellId: crossingTarget(state) });
    expect(pole!.lapCount).toBe(1);
    expect(state.winnerCarId).toBe(1);
    expect(result.ok).toBe(true);
  });
});

describe('decideBotAction', () => {
  it('picks a move the engine then accepts', () => {
    const state = newRace(5, [
      { isBot: true, ownerId: 'BOT1' },
      { isBot: false, ownerId: 'P2' }
    ]);
    const decision = decideBotAction(ctx, state);

    expect(decision.action.type).toBe('move');
    expect(decision.trace?.selectedCellId).toBeTruthy();
    expect(decision.targets.size).toBeGreaterThan(0);
    expect(applyAction(ctx, state, decision.action).ok).toBe(true);
  });

  const wornInPitLane = (level?: BotLevel) => {
    const state = newRace(5, [
      { isBot: true, ownerId: 'BOT1', ...(level ? { botLevel: level } : {}) },
      { isBot: false, ownerId: 'P2' }
    ]);
    const car = getActiveCar(state);
    car.cellId = 'PIT_04';
    car.lapCount = -1; // the line is still ahead: all 5 laps to go
    car.tire = 10;
    car.fuel = 10;
    return { state, car };
  };

  it('pits when worn out in the pit lane, and fits the cheapest-to-run setup (Normal)', () => {
    const { state, car } = wornInPitLane();
    const decision = decideBotAction(ctx, state);

    // the compound, wing and fuel load are the best for what is left of the 5 laps after the pit exit
    expect(decision.action).toMatchObject({
      type: 'pit',
      setup: { compound: 'medium', wing: 'high', fuelLoad: 50 }
    });
    expect(applyAction(ctx, state, decision.action).ok).toBe(true);
    expect(car).toMatchObject({ tire: 100, fuel: 50, state: 'PITTING', pitServiced: true });
  });

  it('Easy pits at 10 and keeps its own setup', () => {
    const { state, car } = wornInPitLane('easy');
    const decision = decideBotAction(ctx, state);
    expect(decision.action).toMatchObject({ type: 'pit', setup: car.setup });
    expect(applyAction(ctx, state, decision.action).ok).toBe(true);
  });

  describe('by level', () => {
    const duo = (level: BotLevel | undefined) =>
      newRace(5, [
        { isBot: true, ownerId: 'BOT1', ...(level ? { botLevel: level } : {}) },
        { isBot: true, ownerId: 'BOT2' }
      ]);

    it("reads the active car's level when no policy is passed", () => {
      const viaCar = decideBotAction(ctx, duo('easy'));
      expect(viaCar.action).toEqual(decideBotAction(ctx, duo(undefined), 'easy').action);
      expect(decideBotAction(ctx, duo(undefined)).action).toEqual(
        decideBotAction(ctx, duo(undefined), 'normal').action
      );
    });

    it("lets an explicit policy override the car's level (the server's autopilot)", () => {
      const state = duo('hard');
      expect(decideBotAction(ctx, state, 'autopilot').action).toEqual(
        decideBotAction(ctx, duo('normal'), 'autopilot').action
      );
    });

    it('never mutates the race, also for the lookahead', () => {
      for (const level of ['easy', 'normal', 'hard'] as const) {
        const state = duo(level);
        const before = JSON.stringify(state);
        decideBotAction(ctx, state);
        expect(JSON.stringify(state)).toBe(before);
      }
    });

    it('always proposes an action the engine accepts', () => {
      for (const level of ['easy', 'normal', 'hard'] as const) {
        const state = createRace(
          ctx,
          Array.from({ length: 4 }, (_slot, i) => ({
            isBot: true,
            ownerId: `B${i}`,
            botLevel: level
          })),
          2
        );
        for (let i = 0; i < 40 && state.winnerCarId === null; i += 1) {
          expect(applyAction(ctx, state, decideBotAction(ctx, state).action).ok).toBe(true);
        }
      }
    });
  });

  describe('pit planning (Normal)', () => {
    // Long race, the car on the pit-entry feeder cell (lane 1, forwardIndex 19) and nearly empty.
    const setup = (laps: number, lapCount: number, cellId: string, tire = 5, fuel = 20) => {
      const state = newRace(laps, [
        { isBot: true, ownerId: 'BOT1' },
        { isBot: false, ownerId: 'P2' }
      ]);
      const car = getActiveCar(state);
      Object.assign(car, { cellId, lapCount, tire, fuel });
      return state;
    };
    const targetCell = (state: RaceState) => {
      const action = decideBotAction(ctx, state).action;
      if (action.type === 'skip' || action.type === 'setup') throw new Error('unexpected skip');
      return ctx.cellMap.get(action.targetCellId)!;
    };

    it('enters the pit lane when a stop is due and the entry is next', () => {
      const cell = targetCell(setup(12, 4, 'Z20_L1_00'));
      expect(cell.tags).toContain('PIT_ENTRY');
    });

    it('does not stop in a race too short to repay it', () => {
      const cell = targetCell(setup(3, 1, 'Z20_L1_00', 20, 20));
      expect(cell.laneIndex).not.toBe(0);
    });

    it('never enters the pit lane on the final lap', () => {
      const cell = targetCell(setup(12, 11, 'Z20_L1_00', 0, 0));
      expect(cell.laneIndex).not.toBe(0);
    });

    it('drifts to lane 1 towards the entry when a stop is due, and never overshoots it', () => {
      // Z20_L2 is just past the entry; with 5 % tire left it can move 5 (#283) and the longest move would wear the tires
      // out, so it takes a shorter one in lane 1.
      const cell = targetCell(setup(12, 4, 'Z20_L2_00'));
      expect(cell.id).toBe('Z23_L1_00');
      // from 6 cells before it the car lands in lane 1, on the feeder cell (forwardIndex 19) or short of it
      const near = targetCell(setup(12, 4, 'Z14_L2_00', 12));
      expect(near.laneIndex).toBe(1);
      expect(near.forwardIndex).toBeLessThanOrEqual(19);
    });
  });

  it('skips an inactive car without evaluating targets', () => {
    const state = newRace();
    getActiveCar(state).state = 'DNF';
    const decision = decideBotAction(ctx, state);
    expect(decision).toMatchObject({ action: { type: 'skip' }, trace: null, skipNote: 'inactive' });
    expect(applyAction(ctx, state, decision.action).ok).toBe(true);
  });

  it('skips when no target is reachable', () => {
    const state = newRace();
    const car = getActiveCar(state);
    car.moveCycle.spent = [40, 0, 0, 0, 0];
    car.moveCycle.index = 1;
    const decision = decideBotAction(ctx, state);
    expect(decision).toMatchObject({ action: { type: 'skip' }, skipNote: 'no-target' });
  });

  it('is deterministic', () => {
    const a = decideBotAction(ctx, newRace());
    const b = decideBotAction(ctx, newRace());
    expect(a.action).toEqual(b.action);
  });

  it('plays a full bot-only race to a winner', () => {
    const seats = Array.from({ length: 4 }, (_slot, i) => ({
      isBot: true,
      ownerId: `BOT${i + 1}`
    }));
    const state = createRace(ctx, seats, 1);
    for (let i = 0; i < 2000 && state.winnerCarId === null; i += 1) {
      const result = applyAction(ctx, state, decideBotAction(ctx, state).action);
      expect(result.ok).toBe(true);
    }
    expect(state.winnerCarId).not.toBeNull();
  });
});

describe('[autopilot] decideBotAction autopilot policy', () => {
  const seats = Array.from({ length: 3 }, (_slot, i) => ({ isBot: true, ownerId: `BOT${i + 1}` }));

  it('never goes further than Normal, never pits, and is always accepted by the engine', () => {
    const state = createRace(ctx, seats, 2);
    for (let i = 0; i < 400 && state.winnerCarId === null; i += 1) {
      const normal = decideBotAction(ctx, state);
      const auto = decideBotAction(ctx, state, 'autopilot');
      expect(auto.action.type).not.toBe('pit');
      if (auto.action.type === 'move' && normal.action.type === 'move') {
        const distance = (a: typeof auto) =>
          a.targets.get((a.action as { targetCellId: string }).targetCellId)!.distance;
        expect(distance(auto)).toBeLessThanOrEqual(distance(normal));
      }
      expect(decideBotAction(ctx, state, 'autopilot').action).toEqual(auto.action);
      // alternate who plays so the autopilot also drives real positions
      expect(applyAction(ctx, state, (i % 2 === 0 ? auto : normal).action).ok).toBe(true);
    }
  });
});

// Positions from a game, car 1 first, on the small oval.
function placed(cells: string[], points: number, botLevel?: BotLevel): RaceState {
  const state = createRace(
    ctx,
    cells.map((_cell, i) => ({
      isBot: botLevel !== undefined,
      ownerId: `P${i + 1}`,
      ...(botLevel ? { botLevel } : {})
    })),
    5,
    0
  );
  state.cars.forEach((car, i) => {
    car.cellId = cells[i]!;
    car.lapCount = 1;
  });
  const car = getActiveCar(state);
  car.moveCycle.spent = [resources.cycleBudget(car) - points, 0, 0, 0, 0];
  car.moveCycle.index = 1;
  return state;
}

describe('squeeze: pushing past the car ahead (#331) [squeeze]', () => {
  // The owner's position: car 1 on the outside with one free cell, then car 3; the middle lane shut by cars 6 and 8.
  const reported = [
    ...['Z30_L3_00', 'Z02_L1_00', 'Z32_L3_00', 'Z01_L1_00', 'Z06_L1_00', 'Z29_L2_00'],
    ...['Z05_L2_00', 'Z30_L2_00', 'Z09_L1_00', 'Z29_L3_00', 'Z27_L1_00']
  ];

  it('is offered next to the one normal move the owner had, for 7% tire', () => {
    const state = placed(reported, 9);
    getActiveCar(state).setup.compound = 'soft'; // a cap of 9
    getActiveCar(state).moveCycle.spent[0] = resources.cycleBudget(getActiveCar(state)) - 9;
    const car = getActiveCar(state);
    const targets = computeTargets(ctx, state, car);
    expect(targets.get('Z31_L3_00')!.squeezePassed).toBeUndefined();
    const pushes = [...targets].filter(([, info]) => info.squeezePassed);
    expect(pushes.map(([id]) => id)).toEqual(
      ['01', '02', '03', '04', '05', '06', '07'].map((zone) => `Z${zone}_L3_00`)
    );
    const alone = computeTargets(ctx, { ...state, cars: [car] }, car);
    for (const [id, info] of pushes) {
      expect(info.squeezePassed).toBe(1);
      expect(info.moveSpend).toBe(alone.get(id)!.moveSpend);
      expect(info.tireCost).toBeCloseTo(alone.get(id)!.tireCost + 7, 5);
    }
    // the normal move is still there, so no skip
    expect(applyAction(ctx, state, { type: 'skip' })).toMatchObject({ ok: false });
  });

  it('charges the pusher alone, and a pit stop repairs it', () => {
    const state = placed(reported, 8);
    const car = getActiveCar(state);
    const passed = structuredClone(state.cars[2]!);
    const { tireCost } = computeTargets(ctx, state, car).get('Z01_L3_00')!;
    expect(applyAction(ctx, state, { type: 'move', targetCellId: 'Z01_L3_00' })).toMatchObject({
      ok: true,
      moveSpend: 3
    });
    expect(car.tire).toBeCloseTo(100 - tireCost, 5);
    expect(tireCost).toBeGreaterThan(7);
    expect(state.cars[2]).toEqual(passed);
    resources.pitService(car, null);
    expect(car.tire).toBe(100);
  });

  it('never replaces a normal move, even one that costs more points', () => {
    // car 2 ahead, the middle lane free: through it is 3 points, round it more
    const state = placed(['Z02_L1_00', 'Z04_L1_00'], 8);
    const targets = computeTargets(ctx, state, getActiveCar(state));
    const round = targets.get('Z05_L1_00')!;
    expect(round.laneChanges).toBe(2);
    expect(round.moveSpend).toBeGreaterThan(3);
    expect(round.squeezePassed).toBeUndefined();
    // the cells the way round is too long for are pushes
    expect(targets.get('Z10_L1_00')).toMatchObject({ squeezePassed: 1, moveSpend: 8 });
  });

  it('a tire that cannot pay goes to 0, and the car is worn out [worn-out]', () => {
    const state = placed(reported, 8);
    const car = getActiveCar(state);
    car.tire = 3;
    expect(applyAction(ctx, state, { type: 'move', targetCellId: 'Z01_L3_00' }).ok).toBe(true);
    expect(car.tire).toBe(0);
    expect(resources.moveCap(car)).toBe(4);
  });

  // Car 1 in the middle lane, blocker ahead in its lane and both neighbouring-lane cells ahead taken.
  const walledIn = ['Z05_L2_00', 'Z06_L2_00', 'Z06_L1_00', 'Z06_L3_00'];

  it('a boxed-in car has only pushes, and may skip instead of paying [skip-only-when-stuck]', () => {
    const state = placed(walledIn, 8);
    const targets = computeTargets(ctx, state, getActiveCar(state));
    expect(targets.size).toBeGreaterThan(0);
    for (const info of targets.values()) expect(info.squeezePassed).toBe(1);
    expect(applyAction(ctx, state, { type: 'skip' }).ok).toBe(true);
  });

  it('is offered next to a pit entry that is the only normal target (#137)', () => {
    const state = placed(['Z20_L1_00', 'Z21_L1_00', 'Z22_L2_00', 'Z23_L2_00'], 7);
    const targets = computeTargets(ctx, state, getActiveCar(state));
    expect(targets.has('PIT_00')).toBe(true);
    expect(targets.get('Z22_L1_00')).toMatchObject({ squeezePassed: 1, moveSpend: 2 });
  });

  it.each(['easy', 'normal', 'hard', 'autopilot'] as const)(
    '%s bot pushes past instead of skipping',
    (level) => {
      const state = placed(walledIn, 8, level === 'autopilot' ? 'normal' : level);
      const decision = decideBotAction(ctx, state, level);
      expect(decision.action.type).toBe('move');
      expect(applyAction(ctx, state, decision.action).ok).toBe(true);
    }
  );

  it('the autopilot spends no tire of an absent player on a push it can avoid [autopilot]', () => {
    const state = placed(reported, 8);
    expect(decideBotAction(ctx, state, 'autopilot').action).toEqual({
      type: 'move',
      targetCellId: 'Z31_L3_00'
    });
  });

  it('a Normal bot pushes with tire to spare, and holds back when the tire would not last', () => {
    const picks = (tire: number) => {
      const state = placed(reported, 8, 'normal');
      Object.assign(getActiveCar(state), { tire, fuel: 100, lapCount: 3 });
      const { action, targets } = decideBotAction(ctx, state);
      return (
        action.type === 'move' && targets.get(action.targetCellId)!.squeezePassed !== undefined
      );
    };
    expect(picks(100)).toBe(true);
    expect(picks(20)).toBe(false);
  });

  it('a Normal bot does not pay the tire of a push for a single cell more, on a tire that would last', () => {
    // alone in front of it, car 2: 8 cells further without a push, 9 with one
    const state = placed(['Z03_L3_00', 'Z05_L3_00'], 9, 'normal');
    getActiveCar(state).lapCount = 4;
    getActiveCar(state).setup.compound = 'soft'; // the one that can go 9
    const { action, targets } = decideBotAction(ctx, state);
    expect(targets.get('Z12_L3_00')).toMatchObject({ squeezePassed: 1, distance: 9 });
    expect(action).toEqual({ type: 'move', targetCellId: 'Z11_L3_00' });
  });
});

describe('squeeze out of a blocked pit exit [pit-exit-squeeze]', () => {
  function exitRace() {
    const state = newRace(5, [
      { isBot: true, ownerId: 'B1' },
      { isBot: true, ownerId: 'B2' }
    ]);
    const car = state.cars[0]!;
    car.cellId = 'PIT_21';
    car.pitServiced = true;
    state.cars[1]!.cellId = 'Z14_L1_00';
    return { state, car };
  }

  it('may push out or skip, and has nothing but the skip when the budget is too small', () => {
    const { state, car } = exitRace();
    expect([...computeTargets(ctx, state, car).keys()].sort()).toEqual(['Z15_L1_00', 'Z16_L1_00']);
    expect(applyAction(ctx, structuredClone(state), { type: 'skip' }).ok).toBe(true);
    car.moveCycle.spent = [38, 0, 0, 0, 0];
    car.moveCycle.index = 1;
    expect(computeTargets(ctx, state, car).size).toBe(0);
    expect(applyAction(ctx, state, { type: 'skip' }).ok).toBe(true);
  });

  it('applies the squeeze: leaves the pit lane on lane 1, 7% tire, pit state reset, no lap', () => {
    const { state, car } = exitRace();
    car.lapCount = 0;
    expect(applyAction(ctx, state, { type: 'move', targetCellId: 'Z15_L1_00' })).toMatchObject({
      ok: true,
      moveSpend: 3
    });
    expect(car.tire).toBeLessThan(93);
    expect(car).toMatchObject({
      cellId: 'Z15_L1_00',
      pitServiced: false,
      lapCount: 0
    });
    expect(car.moveCycle.spent[0]).toBe(3);
  });

  it('gives a serviced car no pit-box targets and keeps the normal exit when free', () => {
    const { state, car } = exitRace();
    state.cars[1]!.cellId = 'Z17_L1_00';
    expect([...computeTargets(ctx, state, car).keys()]).toEqual([
      'Z14_L1_00',
      'Z15_L1_00',
      'Z16_L1_00'
    ]);
    car.cellId = 'BOX_01'; // serviced: out of the box and on, never into another
    expect([...computeTargets(ctx, state, car).keys()]).toEqual([
      'PIT_06',
      'PIT_07',
      'PIT_08',
      'PIT_09',
      'PIT_10'
    ]);
  });

  it.each(['easy', 'normal', 'hard', 'autopilot'] as const)(
    '%s bot squeezes out instead of skipping',
    (level) => {
      const { state } = exitRace();
      const decision = decideBotAction(ctx, state, level);
      expect(decision.action.type).toBe('move');
      expect(applyAction(ctx, state, decision.action).ok).toBe(true);
    }
  );
});

describe('grid setup and the wing [grid-setup]', () => {
  const fresh = () =>
    newRace(5, [
      { isBot: false, ownerId: 'P1' },
      { isBot: false, ownerId: 'P2' }
    ]);
  const lowSoft: CarSetup = {
    compound: 'soft',
    psi: { fl: 32, fr: 32, rl: 32, rr: 32 },
    wing: 'low'
  };

  it("changes the car's setup for free and leaves the turn with the same car", () => {
    const state = fresh();
    const result = applyAction(ctx, state, { type: 'setup', setup: lowSoft });
    expect(result).toMatchObject({ ok: true, carId: 1, moveSpend: 0 });
    expect(getActiveCar(state)).toMatchObject({ carId: 1, setup: lowSoft });
    expect(getActiveCar(state).moveCycle.index).toBe(0);
  });

  it('can be changed again until the car has played a turn', () => {
    const state = fresh();
    expect(applyAction(ctx, state, { type: 'setup', setup: lowSoft }).ok).toBe(true);
    expect(applyAction(ctx, state, { type: 'setup', setup: { ...lowSoft, wing: 'high' } }).ok).toBe(
      true
    );
    expect(getActiveCar(state).setup.wing).toBe('high');
  });

  it("is refused after the car's first move, and for another car's later turn", () => {
    const state = fresh();
    expect(applyAction(ctx, state, { type: 'move', targetCellId: firstTarget(state) }).ok).toBe(
      true
    );
    expect(getActiveCar(state).carId).toBe(2);
    // car 2 has not moved yet: it can still set up
    expect(applyAction(ctx, state, { type: 'setup', setup: lowSoft }).ok).toBe(true);
    expect(applyAction(ctx, state, { type: 'move', targetCellId: firstTarget(state) }).ok).toBe(
      true
    );
    // back to car 1, which has moved
    expect(applyAction(ctx, state, { type: 'setup', setup: lowSoft })).toEqual({
      ok: false,
      reason: 'setup_locked'
    });
    expect(getActiveCar(state).setup.wing).toBe('medium');
  });

  it('rejects an invalid setup and leaves the car untouched', () => {
    const state = fresh();
    const bad = { ...lowSoft, wing: 'huge' as never };
    expect(applyAction(ctx, state, { type: 'setup', setup: bad })).toEqual({
      ok: false,
      reason: 'invalid_setup'
    });
    expect(getActiveCar(state).setup.wing).toBe('medium');
  });

  it('gives every bot and every human the setup suggested for the distance', () => {
    const state = createRace(
      ctx,
      [
        { isBot: true, ownerId: 'B1', botLevel: 'normal' },
        { isBot: true, ownerId: 'B2', botLevel: 'easy' },
        { isBot: false, ownerId: 'P3' }
      ],
      3,
      0
    );
    const sprint = { compound: 'soft', wing: 'medium', fuelLoad: 40 };
    for (const car of state.cars) expect(car.setup).toMatchObject(sprint);
  });
});

describe('drafting turns and the slingshot [drafting] [slingshot]', () => {
  const humans = (): RaceState =>
    newRace(5, [
      { isBot: false, ownerId: 'P1' },
      { isBot: false, ownerId: 'P2' },
      { isBot: false, ownerId: 'P3' }
    ]);
  // Car 1 in lane 1 at Z05, car 2 three cells ahead of it in the same lane (a move to Z06 or Z07 ends tucked in behind
  // it); car 3 out of the way. Car 1 plays first.
  const draftRace = (): RaceState => {
    const state = humans();
    const [c1, c2, c3] = state.cars as [Car, Car, Car];
    Object.assign(c1, { cellId: 'Z05_L1_00', lapCount: 0 });
    Object.assign(c2, { cellId: 'Z08_L1_00', lapCount: 0 });
    Object.assign(c3, { cellId: 'Z20_L3_00', lapCount: 0 });
    return state;
  };
  // Hands the turn back to car 1 with the other cars where the test wants them.
  const backToCar1 = (state: RaceState, car2At: string) => {
    const [, c2, c3] = state.cars as [Car, Car, Car];
    // Whatever the standings make of the order (leader first), cars 2 and 3 play now, then car 1.
    for (const car of [c2, c3]) {
      setActiveCar(state, car.carId);
      expect(
        applyAction(ctx, state, { type: 'move', targetCellId: firstTargetFor(state, car) }).ok
      ).toBe(true);
    }
    c2.cellId = car2At;
    c3.cellId = 'Z20_L3_00';
    setActiveCar(state, 1);
    expect(getActiveCar(state).carId).toBe(1);
  };
  const firstTargetFor = (state: RaceState, car: Car): string => {
    expect(getActiveCar(state).carId).toBe(car.carId);
    return firstTarget(state);
  };

  it('a move that ends 1-2 cells behind a car is in its tow for the next move, whatever the leader does', () => {
    const state = draftRace();
    const car1 = state.cars[0]!;
    // nothing to tow behind yet: the plain price of the longest move
    const plain = [...computeTargets(ctx, state, car1).values()].reduce((a, b) =>
      b.distance > a.distance ? b : a
    );
    expect(plain.drafted).toBeUndefined();

    // the move ends 2 cells behind car 2: the run is 1
    expect(applyAction(ctx, state, { type: 'move', targetCellId: 'Z06_L1_00' }).ok).toBe(true);
    expect(car1.draftTurns).toBe(1);

    // car 2 has run away (that is what a leader does between two turns): the tow is still there
    backToCar1(state, 'Z20_L1_00');
    const targets = [...computeTargets(ctx, state, car1).values()].filter((t) => !t.isPitTrigger);
    expect(targets.length).toBeGreaterThan(0);
    for (const t of targets) expect(t.drafted).toBe(true);
    const towed = targets.find((t) => t.distance === plain.distance)!;
    expect(towed.fuelCost).toBeLessThan(plain.fuelCost);
  });

  it('two moves in a row that end tucked in open the slingshot: a lane change without its surcharge, and a cell', () => {
    const state = draftRace();
    const car1 = state.cars[0]!;
    expect(applyAction(ctx, state, { type: 'move', targetCellId: 'Z06_L1_00' }).ok).toBe(true); // 2 behind car 2
    expect(car1.draftTurns).toBe(1);

    backToCar1(state, 'Z09_L1_00');
    expect(computeTargets(ctx, state, car1).get('Z09_L2_00')?.slingshot).toBeUndefined(); // not ready yet
    expect(applyAction(ctx, state, { type: 'move', targetCellId: 'Z07_L1_00' }).ok).toBe(true); // 2 behind again
    expect(car1.draftTurns).toBe(2);

    backToCar1(state, 'Z20_L1_00'); // the leader is gone
    const offered = [...computeTargets(ctx, state, car1).values()];
    const slingshots = offered.filter((t) => t.slingshot);
    expect(slingshots.length).toBeGreaterThan(0);
    const full = computeTargets(ctx, state, { ...car1, draftTurns: 1 });
    for (const [id, t] of computeTargets(ctx, state, car1)) {
      if (!t.slingshot) continue;
      expect(t.drafted).toBe(true);
      // 2 points less than without it, never under 1; cells without a full price are out of reach at it
      const price = full.get(id)?.moveSpend;
      if (price) expect(t.moveSpend).toBe(Math.max(1, price - 2));
      else expect(t.slingshotOnly).toBe(true);
    }
    // a same-lane move has no surcharge to waive
    expect(computeTargets(ctx, state, car1).get('Z08_L1_00')?.slingshot).toBeUndefined();
  });

  it('a move that ends out of the tow breaks the run', () => {
    const state = draftRace();
    const car1 = state.cars[0]!;
    expect(applyAction(ctx, state, { type: 'move', targetCellId: 'Z06_L1_00' }).ok).toBe(true);
    expect(car1.draftTurns).toBe(1);

    backToCar1(state, 'Z20_L1_00');
    // Z12 is nowhere near a car in its lane: it ends untucked
    expect(applyAction(ctx, state, { type: 'move', targetCellId: 'Z12_L1_00' }).ok).toBe(true);
    expect(car1.draftTurns).toBe(0);
  });

  it('a car ends tucked in behind a car that was already there, in its own lane only', () => {
    const state = draftRace();
    const car1 = state.cars[0]!;
    // Z06_L2 is beside nothing and two cells ahead of car 2's lane neighbour: a different lane does not tow
    expect(applyAction(ctx, state, { type: 'move', targetCellId: 'Z06_L2_00' }).ok).toBe(true);
    expect(car1.draftTurns).toBe(0);
  });

  it('a setup is not a turn: it leaves the counter alone', () => {
    const state = draftRace();
    const car1 = state.cars[0]!;
    car1.draftTurns = 1;
    expect(
      applyAction(ctx, state, { type: 'setup', setup: { ...car1.setup, wing: 'low' } }).ok
    ).toBe(true);
    expect(car1.draftTurns).toBe(1);
  });

  it('charges the discounted wear and the slingshot price when the move is played', () => {
    const state = draftRace();
    const car1 = state.cars[0]!;
    car1.draftTurns = 2;
    const tire = car1.tire;
    const fuel = car1.fuel;
    const info = computeTargets(ctx, state, car1).get('Z08_L2_00')!;
    expect(info.slingshot).toBe(true);
    const result = applyAction(ctx, state, { type: 'move', targetCellId: 'Z08_L2_00' });
    expect(result).toMatchObject({ ok: true, moveSpend: info.moveSpend });
    expect(tire - car1.tire).toBeCloseTo(info.tireCost, 9);
    expect(fuel - car1.fuel).toBeCloseTo(info.fuelCost, 9);
    expect(car1.moveCycle.spent[0]).toBe(2);
    expect(car1.slingshots).toBe(1);
    expect(car1.draftTurns).toBe(0); // used up
  });

  it('a slingshot is used up: ending it tucked in is the first move of a new run (#345)', () => {
    const state = draftRace();
    const car1 = state.cars[0]!;
    car1.draftTurns = 5;
    state.cars[2]!.cellId = 'Z09_L2_00';
    expect(applyAction(ctx, state, { type: 'move', targetCellId: 'Z08_L2_00' }).ok).toBe(true);
    expect(car1.slingshots).toBe(1);
    expect(car1.draftTurns).toBe(1);
  });

  it('a slingshot is kept by a move that gains nothing from it (#345)', () => {
    const state = draftRace();
    const car1 = state.cars[0]!;
    car1.draftTurns = 2;
    expect(applyAction(ctx, state, { type: 'move', targetCellId: 'Z07_L1_00' }).ok).toBe(true);
    expect(car1.draftTurns).toBe(3);
    // worn tires: a step to the side has no surcharge to waive
    const worn = draftRace();
    const slow = worn.cars[0]!;
    Object.assign(slow, { cellId: 'Z20_L3_00', draftTurns: 2, tire: 20 });
    worn.cars[2]!.cellId = 'Z25_L2_00';
    expect(applyAction(ctx, worn, { type: 'move', targetCellId: 'Z24_L2_00' }).ok).toBe(true);
    expect(slow.slingshots ?? 0).toBe(0);
    expect(slow.draftTurns).toBe(3);
  });

  it.each([
    { car: 'fresh tires', edit: { tire: 25 }, extra: true },
    { car: 'worn tires', edit: { tire: 24.9 }, extra: false },
    { car: 'empty tires', edit: { tire: 0 }, extra: false },
    { car: 'an empty tank', edit: { fuel: 0 }, extra: false }
  ])('$car: the slingshot gives a cell past the cap: $extra (#345)', ({ edit, extra }) => {
    const state = draftRace();
    const car1 = state.cars[0]!;
    Object.assign(car1, { draftTurns: 2 }, edit);
    state.cars[1]!.cellId = 'Z20_L1_00';
    const cap = resources.moveCap(car1);
    const changes = [...computeTargets(ctx, state, car1)]
      .filter(([id]) => ctx.cellMap.get(id)!.laneIndex === 2)
      .map(([, t]) => t);
    expect(Math.max(...changes.map((t) => t.distance)) > cap).toBe(extra);
    expect(Math.max(...changes.map((t) => t.moveSpend!))).toBe(cap);
    expect(changes.some((t) => t.slingshotCell)).toBe(extra);
  });

  it('5 points left and a car 6 cells ahead: the slingshot ends level with it, on both sides (#345)', () => {
    const state = humans();
    const [c1, c2, c3] = state.cars as [Car, Car, Car];
    Object.assign(c1, { cellId: 'Z02_L2_00', draftTurns: 2 });
    Object.assign(c2, { cellId: 'Z08_L2_00' });
    Object.assign(c3, { cellId: 'Z20_L3_00' });
    c1.moveCycle = { index: 4, spent: [resources.cycleBudget(c1) - 5, 0, 0, 0, 0] };
    const price = (id: string) => computeTargets(ctx, state, c1).get(id)?.moveSpend;
    expect([price('Z08_L1_00'), price('Z08_L3_00')]).toEqual([5, 5]);
    expect([price('Z09_L1_00'), price('Z09_L3_00')]).toEqual([undefined, undefined]);
    c1.draftTurns = 1;
    expect([price('Z08_L1_00'), price('Z08_L3_00')]).toEqual([undefined, undefined]);
  });

  it('a drafted move that is not a slingshot is not counted as one', () => {
    const state = draftRace();
    const car1 = state.cars[0]!;
    car1.draftTurns = 2;
    const result = applyAction(ctx, state, { type: 'move', targetCellId: 'Z06_L1_00' });
    expect(result.ok).toBe(true);
    expect(car1.slingshots ?? 0).toBe(0);
  });
});

describe('the pit entry ends a move from the track (#329) [pit-entry]', () => {
  // A car on the lane-1 cell before the pit entry, and one further along lane 1 that it would pass through the pits.
  it('offers no move through the whole pit lane past a car, and still offers the entry', () => {
    const seats = ['P1', 'P2'].map((ownerId) => ({ isBot: false, ownerId }));
    const state = createRace(ctx, seats, 5);
    Object.assign(state.cars[0]!, { cellId: 'Z20_L1_00', lapCount: 0 });
    Object.assign(state.cars[1]!, { cellId: 'Z13_L1_00', lapCount: 1 });
    const targets = computeTargets(ctx, state, getActiveCar(state));
    expect(targets.has('PIT_00')).toBe(true);
    expect(targets.has('Z14_L1_00')).toBe(false);
    expect(applyAction(ctx, state, { type: 'move', targetCellId: 'Z14_L1_00' }).ok).toBe(false);
  });
});

describe('the leader plays first each round (#138) [leader-first]', () => {
  const progressOf = (state: RaceState, carId: number) => {
    const car = state.cars.find((c) => c.carId === carId)!;
    return (
      (car.lapCount ?? 0) * ctx.trackIndex.spineLen +
      rankPosition(ctx.trackIndex, ctx.cellMap.get(car.cellId)!)
    );
  };

  // One round: cars 1 and 2 take their shortest move, car 3 (last to play) its longest.
  function playRound() {
    const state = createRace(ctx, SEATS, 5);
    const before = [...state.turn.order];
    for (let i = 0; i < before.length; i += 1) {
      const car = getActiveCar(state);
      const byPosition = [...computeTargets(ctx, state, car).keys()].sort(
        (a, b) =>
          rankPosition(ctx.trackIndex, ctx.cellMap.get(a)!) -
          rankPosition(ctx.trackIndex, ctx.cellMap.get(b)!)
      );
      const pick = car.carId === 3 ? byPosition.at(-1)! : byPosition[0]!;
      expect(applyAction(ctx, state, { type: 'move', targetCellId: pick }).ok).toBe(true);
      if (i < before.length - 1) expect(state.turn.order).toEqual(before);
    }
    return { state, before };
  }

  it('re-sorts the order by the standings when the round wraps, and keeps the same cars', () => {
    const { state, before } = playRound();
    expect(state.turn.index).toBe(0);
    expect(state.turn.order[0]).toBe(3);
    expect([...state.turn.order].sort()).toEqual([...before].sort());
    const progress = state.turn.order.map((id) => progressOf(state, id));
    expect(progress).toEqual([...progress].sort((a, b) => b - a));
  });
});

describe('bends wear the tires (#297) [bend-wear]', () => {
  const offered = () => {
    const state = createRace(ctx, [{ isBot: false, ownerId: 'P1' }], 5);
    const car = getActiveCar(state);
    car.cellId = 'Z06_L2_00'; // the next cells are the first bend
    return { state, car, targets: computeTargets(ctx, state, car) };
  };
  const inLane = (targets: ReturnType<typeof computeTargets>, lane: number) =>
    [...targets].filter(([id]) => ctx.cellMap.get(id)!.laneIndex === lane);

  it('wears the tires less in the wider lane over the same cells of a bend', () => {
    const { targets } = offered();
    const tire = (lane: number) => inLane(targets, lane).find(([, t]) => t.distance === 5)![1];
    expect(tire(3).tireCost).toBeLessThan(tire(2).tireCost);
    expect(tire(2).tireCost).toBeLessThan(tire(1).tireCost);
  });

  it('burns fuel by length only: the same per cell in every lane', () => {
    const { targets } = offered();
    const perCell = (lane: number) =>
      inLane(targets, lane)
        .filter(([, t]) => t.distance === 5)
        .map(([, t]) => t.fuelCost / t.distance);
    expect(perCell(1)[0]).toBeCloseTo(perCell(2)[0]!, 0);
  });

  // #289: the outside is easy on tires, so a car short of them stayed there and drove past the entry.
  it.each(['hard', 'normal'] as const)('a %s bot due a stop comes in from lane 3', (botLevel) => {
    const state = createRace(ctx, [{ isBot: true, ownerId: 'BOT1', botLevel }], 12);
    const car = getActiveCar(state);
    Object.assign(car, { cellId: 'Z06_L3_00', lapCount: 5, tire: 30, fuel: 25 });
    while (car.lapCount === 5 && !car.pitServiced) {
      expect(applyAction(ctx, state, decideBotAction(ctx, state).action).ok).toBe(true);
    }
    expect(ctx.cellMap.get(car.cellId)!.laneIndex).toBe(0);
  });

  it('a bot due a stop waits short of a taken entry when the next lap would be on empty', () => {
    const cars = [1, 2].map((i) => ({ isBot: true, ownerId: `BOT${i}` }));
    const state = createRace(ctx, cars, 12);
    const car = getActiveCar(state);
    const entry = 'Z20_L1_00'; // the lane-1 cell a stop starts from
    Object.assign(car, { cellId: 'Z17_L1_00', lapCount: 5, tire: 15, fuel: 25 });
    Object.assign(
      state.cars.find((c) => c !== car)!,
      { cellId: entry, lapCount: 5 }
    );
    expect(applyAction(ctx, state, decideBotAction(ctx, state, 'normal').action).ok).toBe(true);
    const at = ctx.cellMap.get(car.cellId)!.forwardIndex;
    expect(at).toBeGreaterThan(ctx.cellMap.get('Z17_L1_00')!.forwardIndex);
    expect(at).toBeLessThan(ctx.cellMap.get(entry)!.forwardIndex);
  });

  it('a bot due a stop does not end beside the last lane-1 cell before the entry', () => {
    const state = createRace(ctx, [{ isBot: true, ownerId: 'BOT1' }], 12);
    const car = getActiveCar(state);
    Object.assign(car, { cellId: 'Z15_L2_00', lapCount: 5, tire: 25, fuel: 20 });
    const scores = new Map(
      decideBotAction(ctx, state, 'normal').trace!.candidates.map((c) => [c.cellId, c.score])
    );
    // Z21_L2 is level with the entry's lane-1 cell: one cell short of it a car can still come in, level it cannot.
    expect(scores.get('Z20_L2_00')).toBeGreaterThan(scores.get('Z21_L2_00')!);
  });

  it('applies the price of the target lane to the car', () => {
    const { state, car, targets } = offered();
    const [id, info] = inLane(targets, 2)[0]!;
    const tire = car.tire;
    expect(applyAction(ctx, state, { type: 'move', targetCellId: id }).ok).toBe(true);
    expect(tire - car.tire).toBeCloseTo(info.tireCost, 5);
  });
});
