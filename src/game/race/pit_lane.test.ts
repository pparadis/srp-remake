import { describe, expect, it } from 'vitest';
import big from '../../../public/tracks/oval32_3lanes.json';
import small from '../../../public/tracks/oval16_3lanes.json';
import { MAX_CARS } from './limits';
import { PIT_SPEED } from '../constants';
import type { Car } from '../types/car';
import type { TrackData } from '../types/track';
import {
  applyAction,
  canSkipTurn,
  computeTargets,
  createRace,
  createRaceContext,
  decideBotAction,
  getActiveCar,
  type RaceContext,
  type RaceState
} from './race_engine';

// The pit lane (#332): one box per car, a driving lane with a speed limit, and the way out past the next box.
const oval = createRaceContext(small as unknown as TrackData);
const bigOval = createRaceContext(big as unknown as TrackData);

/** A race with car `carId` to play from `cellId`, the other cars where `others` says or parked on lane 3. */
function position(
  ctx: RaceContext,
  carId: number,
  cellId: string,
  others: Record<number, string> = {}
): { state: RaceState; car: Car } {
  const count = Math.max(carId, 2, ...Object.keys(others).map(Number));
  const state = createRace(
    ctx,
    Array.from({ length: count }, (_slot, i) => ({ isBot: true, ownerId: `B${i + 1}` })),
    9
  );
  for (const c of state.cars) {
    c.cellId = others[c.carId] ?? `Z${String(c.carId + 4).padStart(2, '0')}_L3_00`;
    c.lapCount = 1;
  }
  state.turn.index = state.turn.order.indexOf(carId);
  const car = getActiveCar(state);
  car.cellId = cellId;
  return { state, car };
}
const ids = (ctx: RaceContext, p: { state: RaceState; car: Car }) => [
  ...computeTargets(ctx, p.state, p.car).keys()
];

/** Turns from the pit entry (that move included) back onto lane 1 for a car alone in the pits, driving as far as it may. */
function stopTurns(ctx: RaceContext, carId: number): number {
  const feeder = ctx.track.cells.find((c) =>
    c.next.some((id) => ctx.cellMap.get(id)?.tags?.includes('PIT_ENTRY'))
  )!;
  const { state, car } = position(ctx, carId, feeder.id);
  state.cars = state.cars.filter((c) => c.carId === carId);
  state.turn = { order: [carId], index: 0 };
  const entry = feeder.next.find((id) => ctx.cellMap.get(id)!.tags?.includes('PIT_ENTRY'))!;
  expect(applyAction(ctx, state, { type: 'move', targetCellId: entry }).ok).toBe(true);
  let turns = 1;
  let served = 0;
  while (ctx.cellMap.get(car.cellId)!.laneIndex === 0) {
    const action = decideBotAction(ctx, state).action;
    if (action.type === 'pit') served += 1; // alone on the track, the lost turn is served at once
    expect(applyAction(ctx, state, action).ok).toBe(true);
    turns += action.type === 'pit' ? 2 : 1;
  }
  expect(served).toBe(1);
  return turns;
}

describe('one pit box per car (#332) [own-pit-box]', () => {
  it('offers a car its own box, and never another, taken or free', () => {
    const p = position(oval, 6, 'PIT_05');
    const boxes = ids(oval, p).filter((id) => id.startsWith('BOX'));
    expect(boxes).toEqual(['BOX_06']);
    expect(computeTargets(oval, p.state, p.car).get('BOX_06')).toMatchObject({
      isPitTrigger: true,
      distance: 5
    });
    const refused = applyAction(oval, p.state, {
      type: 'pit',
      targetCellId: 'BOX_05',
      setup: p.car.setup
    });
    expect(refused.ok).toBe(false);
  });

  it('comes in for a stop: a car does not drive past its own box before the service', () => {
    // box 6 stands beside PIT_10 and is entered from PIT_09
    expect(ids(oval, position(oval, 6, 'PIT_07'))).toEqual(['PIT_08', 'PIT_09', 'BOX_06']);
  });
});

describe('the pit speed limit (#332) [pit-lane]', () => {
  it('drives up to the limit, one cell after the other', () => {
    const p = position(oval, 11, 'PIT_00');
    expect(ids(oval, p)).toEqual(['PIT_01', 'PIT_02', 'PIT_03', 'PIT_04', 'PIT_05']);
    expect(PIT_SPEED).toBe(5);
  });

  it('costs no move points and no wear, so an empty car still gets in and out', () => {
    const p = position(oval, 11, 'PIT_00');
    p.car.moveCycle.spent = p.car.moveCycle.spent.map(() => 9);
    p.car.tire = 0;
    p.car.fuel = 0;
    const targets = computeTargets(oval, p.state, p.car);
    expect(targets.size).toBe(PIT_SPEED);
    for (const t of targets.values()) {
      expect([t.moveSpend, t.tireCost, t.fuelCost]).toEqual([0, 0, 0]);
    }
  });

  it('stops at the pit exit, and joins the inside lane on the next move', () => {
    const p = position(oval, 2, 'PIT_19');
    p.car.pitServiced = true;
    expect(ids(oval, p)).toEqual(['PIT_20', 'PIT_21']);
    p.car.cellId = 'PIT_21';
    expect(ids(oval, p)).toEqual(['Z14_L1_00']);
  });
});

describe('a car in the way in the pit lane (#332) [pit-lane-blocked]', () => {
  it('never drives through a car: it queues behind it, or waits when it is right there', () => {
    expect(ids(oval, position(oval, 11, 'PIT_00', { 9: 'PIT_03' }))).toEqual(['PIT_01', 'PIT_02']);
    const stuck = position(oval, 11, 'PIT_00', { 9: 'PIT_01' });
    expect(ids(oval, stuck)).toEqual([]);
    expect(applyAction(oval, stuck.state, { type: 'skip' }).ok).toBe(true);
  });

  it('pulls out onto the cell in front of the next box: only a car there blocks it', () => {
    const serviced = (others: Record<number, string>) => {
      const p = position(oval, 6, 'BOX_06', others);
      p.car.pitServiced = true;
      return p;
    };
    // beside its own box (PIT_10): no trouble
    expect(ids(oval, serviced({ 9: 'PIT_10' }))).toContain('PIT_11');
    // in front of box 7 (PIT_11): blocked, a skip is the way to wait
    const blocked = serviced({ 9: 'PIT_11' });
    expect(ids(oval, blocked)).toEqual([]);
    expect(canSkipTurn(oval, blocked.car, computeTargets(oval, blocked.state, blocked.car))).toBe(
      true
    );
    // further on: out, and up behind it
    expect(ids(oval, serviced({ 9: 'PIT_14' }))).toEqual(['PIT_11', 'PIT_12', 'PIT_13']);
  });

  it('a bot waits in its box and leaves once the lane is clear', () => {
    const p = position(oval, 6, 'BOX_06', { 9: 'PIT_11' });
    p.car.pitServiced = true;
    expect(decideBotAction(oval, p.state).action).toEqual({ type: 'skip' });
    p.state.cars.find((c) => c.carId === 9)!.cellId = 'Z03_L3_00';
    expect(decideBotAction(oval, p.state).action).toEqual({ type: 'move', targetCellId: 'PIT_15' });
  });
});

describe('every box costs the same (#332) [equal-pit-stop]', () => {
  it.each([
    ['small', oval, 8],
    ['big', bigOval, 7]
  ] as const)('on the %s oval, with a clear lane', (_name, ctx, turns) => {
    const all = Array.from({ length: MAX_CARS }, (_slot, i) => stopTurns(ctx, i + 1));
    expect(all).toEqual(all.map(() => turns));
  });

  it.each([
    ['small', oval],
    ['big', bigOval]
  ] as const)(
    '11 cars in the pits at once all get their service and leave (%s oval)',
    (_name, ctx) => {
      const { state } = position(ctx, 11, 'PIT_00');
      state.cars.forEach((c, i) => {
        c.cellId = `PIT_${String(i).padStart(2, '0')}`;
        c.lapCount = 1;
      });
      const served = new Set<number>();
      const out = new Set<number>();
      for (let turn = 0; turn < 400 && out.size < 11; turn += 1) {
        const car = getActiveCar(state);
        const action = decideBotAction(ctx, state).action;
        if (action.type === 'pit') served.add(car.carId);
        expect(applyAction(ctx, state, action).ok).toBe(true);
        if (ctx.cellMap.get(car.cellId)!.laneIndex !== 0) out.add(car.carId);
      }
      expect(served.size).toBe(11);
      expect(out.size).toBe(11);
    }
  );
});
