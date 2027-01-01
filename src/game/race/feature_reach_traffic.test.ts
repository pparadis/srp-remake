import { describe, expect, it } from 'vitest';
import { must } from '../must';
import { rankPosition } from '../systems/track_index';
import { bigCtx, ctx, LEVELS, pct } from './feature_reach_races';
import { MAX_CARS } from './limits';
import {
  applyAction,
  computeTargets,
  createRace,
  decideBotAction,
  getActiveCar
} from './race_engine';

// Reachability (see feature_reach.test.ts): full fields, the play order, and the bends and lanes.
// #340: a push out of the pit exit and a busy pit lane need a full, long race. Small oval, 11 Normal bots, 25 laps.
describe('squeezes and a busy pit lane come up in long races of a full field', () => {
  let onTrack = 0;
  let pitExit = 0;
  let waits = 0; // turns in the pit lane with a car right ahead: nothing to do but wait (#332)
  let heldUp = 0; // ... or with one close enough to shorten the move
  let pitTurns = 0;
  const stopsOfBox = new Map<number, number>();
  const seeds = 24;
  for (let seed = 1; seed <= seeds; seed += 1) {
    const state = createRace(
      ctx,
      Array.from({ length: MAX_CARS }, (_slot, i) => ({ isBot: true, ownerId: `B${i}` })),
      25,
      seed
    );
    for (let turn = 0; turn < 600 * MAX_CARS && state.winnerCarId === null; turn += 1) {
      const car = getActiveCar(state);
      const { action, targets } = decideBotAction(ctx, state, 'normal');
      const from = ctx.cellMap.get(car.cellId)!;
      if (action.type === 'pit') {
        stopsOfBox.set(car.carId, (stopsOfBox.get(car.carId) ?? 0) + 1);
      }
      if (from.laneIndex === 0 && !from.tags?.includes('PIT_EXIT')) {
        pitTurns += 1;
        const clear = computeTargets(ctx, { ...state, cars: [car] }, car).size;
        if (targets.size === 0) waits += 1;
        else if (targets.size < clear) heldUp += 1;
      }
      if (action.type === 'move' && targets.get(action.targetCellId)?.squeezePassed) {
        if (ctx.cellMap.get(car.cellId)!.laneIndex === 0) pitExit += 1;
        else onTrack += 1;
      }
      if (!applyAction(ctx, state, action).ok) throw new Error('bot action refused');
    }
  }

  // Low floors, they only have to notice that a squeeze stopped happening.
  it('cars push past others on the track [squeeze]', () => {
    console.log(
      `squeezes over ${seeds} 25-lap races: ${onTrack} on the track, ${pitExit} at the pit exit`
    );
    expect(onTrack, 'squeezes on the track').toBeGreaterThanOrEqual(10);
  });

  it("cars get in each other's way in the pit lane, now and then [pit-lane-blocked]", () => {
    console.log(
      `pit lane over ${seeds} 25-lap races: ${pitTurns} turns, ${heldUp} held up, ${waits} waiting`
    );
    expect(heldUp + waits, 'turns lost behind a car in the pit lane').toBeGreaterThanOrEqual(5);
    expect(pct(waits, pitTurns), 'turns waiting, %').toBeLessThanOrEqual(10);
  });

  it('every car stops, in its own box [own-pit-box]', () => {
    const stops = [...stopsOfBox].sort(([a], [b]) => a - b);
    console.log(`stops by box: ${stops.map(([box, n]) => `${box}: ${n}`).join(', ')}`);
    expect(stops.map(([box]) => box)).toEqual(Array.from({ length: MAX_CARS }, (_n, i) => i + 1));
  });

  it('a car squeezes out of a blocked pit exit [pit-exit-squeeze]', () => {
    expect(pitExit, 'squeezes out of the pit exit').toBeGreaterThanOrEqual(1);
  });
});

// #138: the play order is re-sorted by the standings every round. Bot-only races, on both ovals.
describe.each([
  { name: 'the oval', raceCtx: ctx },
  { name: 'the big oval', raceCtx: bigCtx }
])('the leader plays first, on $name [leader-first]', ({ name, raceCtx }) => {
  it('re-sorts the order in play, and the leader leads each round', () => {
    let rounds = 0;
    let reordered = 0;
    let unsorted = 0;
    for (const cars of [4, 8]) {
      for (let seed = 1; seed <= 6; seed += 1) {
        const state = createRace(
          raceCtx,
          Array.from({ length: cars }, (_slot, i) => ({
            isBot: true,
            ownerId: `B${i}`,
            botLevel: LEVELS[i % LEVELS.length]!
          })),
          3,
          seed
        );
        const progress = (carId: number) => {
          const car = state.cars.find((c) => c.carId === carId)!;
          return (
            (car.lapCount ?? 0) * raceCtx.trackIndex.spineLen +
            rankPosition(raceCtx.trackIndex, raceCtx.cellMap.get(car.cellId)!)
          );
        };
        for (let turn = 0; turn < 120 * cars && state.winnerCarId === null; turn += 1) {
          const order = [...state.turn.order];
          if (!applyAction(raceCtx, state, decideBotAction(raceCtx, state).action).ok) break;
          if (state.turn.index !== 0) continue;
          rounds += 1;
          if (state.turn.order.some((id, i) => id !== order[i])) reordered += 1;
          // a pit penalty can skip the first car, so check the order itself, not who is on turn
          const p = state.turn.order.map(progress);
          if (p.some((v, i) => i > 0 && v > p[i - 1]!)) unsorted += 1;
        }
      }
    }
    console.log(`${name}: re-sorted the order in ${reordered} of ${rounds} rounds`);
    expect(unsorted, 'rounds that did not start in standing order').toBe(0);
    expect(reordered / rounds, 'rounds where the order changed').toBeGreaterThan(0.05);
    expect(reordered / rounds, 'rounds where the order changed').toBeLessThan(1);
  }, 60_000);
});

// A bend costs tire by its angle (#297). The outside is for passing and the slipstream: no rule sends a car there.
describe('bends and lanes in play [bend-wear]', () => {
  const seeds = Array.from({ length: 8 }, (_slot, i) => i + 1);
  const lanes = () => {
    const landed = [0, 0, 0, 0];
    let moves = 0;
    let inBend = 0;
    for (const cars of [6, 12]) {
      for (const seed of seeds) {
        const state = createRace(
          ctx,
          Array.from({ length: cars }, (_slot, i) => ({
            isBot: true,
            ownerId: `B${i}`,
            botLevel: LEVELS[i % LEVELS.length]!
          })),
          5,
          seed
        );
        for (let turn = 0; turn < 120 * cars && state.winnerCarId === null; turn += 1) {
          const { action, targets } = decideBotAction(ctx, state);
          if (!applyAction(ctx, state, action).ok) {
            applyAction(ctx, state, { type: 'skip' });
            continue;
          }
          if (action.type !== 'move') continue;
          moves += 1;
          if (targets.get(action.targetCellId)?.bendTire) inBend += 1;
          const lane = must(ctx.cellMap.get(action.targetCellId), 'target cell').laneIndex;
          landed[lane] = (landed[lane] ?? 0) + 1;
        }
      }
    }
    const main = landed[1]! + landed[2]! + landed[3]!;
    return {
      lane3Share: pct(landed[3]!, main),
      lane1Share: pct(landed[1]!, main),
      bendShare: pct(inBend, moves)
    };
  };

  it('many moves pay for a bend, and the outside lane is still used', () => {
    const use = lanes();
    console.log(
      `lane 3 share of the main-lane landings: ${use.lane3Share.toFixed(1)}%; ` +
        `lane 1 ${use.lane1Share.toFixed(1)}%; moves that pay for a bend ${use.bendShare.toFixed(0)}%`
    );
    expect(use.bendShare, 'moves that pay for a bend, %').toBeGreaterThanOrEqual(80);
    expect(use.lane3Share, 'lane 3 share, %').toBeGreaterThanOrEqual(5); // 7 to 10 over 24 seed sets
    expect(use.lane3Share, 'lane 3 share, %').toBeLessThanOrEqual(30);
  }, 60_000);
});
