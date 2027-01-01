// What the feature_reach*.test.ts files share: the two tracks and the bot-only races they count.
import type { RaceOption } from '../rules/race_options';
import track from '../../../public/tracks/oval16_3lanes.json';
import bigOval from '../../../public/tracks/oval32_3lanes.json';
import { parseTrack } from '../../validation/track_schema';
import { must } from '../must';
import type { Car } from '../types/car';
import type { TrackData } from '../types/track';
import { lapAhead } from '../systems/track_index';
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

export const ctx = createRaceContext(track as unknown as TrackData);
// The bigger oval (#175): the same rules must come up there too, on twice the cells a lap.
export const bigCtx = createRaceContext(parseTrack(bigOval));
export const LEVELS = ['hard', 'normal', 'easy'] as const;

export interface Reach {
  races: number;
  moves: number;
  /** the car started the move in a tow (it ended its last move 1-2 cells behind a car) */
  inTow: number;
  /** the car ended the move 1-2 cells behind a car */
  endedTucked: number;
  slingshots: number;
  slingshotOnly: number; // ... that end where only the slingshot reaches
  squeezes: number;
  /** ... played although the car had a normal move on the track (#331) */
  squeezesByChoice: number;
  /** turns a player could skip with a move left: only pushes past a car, or the pit entry (#331, #338) */
  pitOrSkips: number;
  /** a same-lane pass round a blocker, or a zig-zag: a route with 2 or more lane changes */
  multiLaneChange: number;
  laneChanges: number;
  /** the move passes 2 or more cars: they stand between the start and the target, in the start or the target lane (#102) */
  passesTwoOrMore: number;
  pitStops: number;
  /** turns on the track where an open pit entry changes the targets on the track: a move through the pit lane (#329) */
  pitDriveThroughs: number;
  /** moves that ran through a whole corner (#267) */
  ranThrough: number;
  /** moves that pushed over the cap, and those that locked up (#271) */
  pushes: number;
  lockups: number;
}

/** The active car's targets on the track with their prices, with the pit entry as it is or taken by one more car. */
function trackTargets(ctx: RaceContext, state: RaceState, car: Car, entryTaken = false): string {
  const entry = must(
    ctx.track.cells.find((c) => c.tags?.includes('PIT_ENTRY')),
    'pit entry'
  );
  const cars = entryTaken ? [...state.cars, { ...car, carId: 99, cellId: entry.id }] : state.cars;
  return [...computeTargets(ctx, { ...state, cars }, car)]
    .filter(([id]) => must(ctx.cellMap.get(id), 'target cell').laneIndex !== 0)
    .map(([id, info]) => `${id}:${info.moveSpend}`)
    .sort()
    .join();
}

export function play(
  ctx: RaceContext,
  carCounts: number[],
  seeds: number[],
  laps: number,
  options?: RaceOption[]
): Reach {
  const reach: Reach = {
    races: 0,
    moves: 0,
    inTow: 0,
    endedTucked: 0,
    slingshots: 0,
    slingshotOnly: 0,
    ranThrough: 0,
    pushes: 0,
    lockups: 0,
    squeezes: 0,
    squeezesByChoice: 0,
    pitOrSkips: 0,
    multiLaneChange: 0,
    laneChanges: 0,
    passesTwoOrMore: 0,
    pitStops: 0,
    pitDriveThroughs: 0
  };
  for (const cars of carCounts) {
    for (const seed of seeds) {
      const state = createRace(
        ctx,
        Array.from({ length: cars }, (_slot, i) => ({
          isBot: true,
          ownerId: `B${i}`,
          botLevel: must(LEVELS[i % LEVELS.length], 'bot level')
        })),
        laps,
        seed,
        undefined,
        options
      );
      reach.races += 1;
      for (let turn = 0; turn < 120 * cars && state.winnerCarId === null; turn += 1) {
        const car = getActiveCar(state);
        const action = decideBotAction(ctx, state).action;
        const info =
          action.type === 'move'
            ? computeTargets(ctx, state, car).get(action.targetCellId)
            : undefined;
        const from = must(ctx.cellMap.get(car.cellId), 'start cell');
        if (
          from.laneIndex !== 0 &&
          trackTargets(ctx, state, car) !== trackTargets(ctx, state, car, true)
        ) {
          reach.pitDriveThroughs += 1;
        }
        const targets = computeTargets(ctx, state, car);
        const maySkip = canSkipTurn(ctx, car, targets);
        if (targets.size > 0 && maySkip) reach.pitOrSkips += 1;
        const towBefore = (car.draftTurns ?? 0) >= 1;
        const result = applyAction(ctx, state, action);
        if (!result.ok) {
          applyAction(ctx, state, { type: 'skip' });
          continue;
        }
        if (action.type === 'pit') reach.pitStops += 1;
        if (action.type !== 'move' || !info) continue;
        reach.moves += 1;
        if (towBefore) reach.inTow += 1;
        if ((car.draftTurns ?? 0) >= 1) reach.endedTucked += 1;
        if (info.slingshotOnly) reach.slingshotOnly += 1;
        if (info.cornerTire) reach.ranThrough += 1;
        if (info.push) reach.pushes += 1;
        if (info.squeezePassed) reach.squeezes += 1;
        if (info.squeezePassed && !maySkip) reach.squeezesByChoice += 1;
        if ((info.laneChanges ?? 0) >= 2) reach.multiLaneChange += 1;
        const to = must(ctx.cellMap.get(action.targetCellId), 'target cell');
        if (to.laneIndex !== from.laneIndex) reach.laneChanges += 1;
        if (!info.squeezePassed) {
          const ahead = lapAhead(ctx.trackIndex, from, to);
          const passed = state.cars.filter((c) => {
            if (c.carId === car.carId) return false;
            const other = must(ctx.cellMap.get(c.cellId), 'car cell');
            if (other.laneIndex !== from.laneIndex && other.laneIndex !== to.laneIndex) {
              return false;
            }
            const d = lapAhead(ctx.trackIndex, from, other);
            return d > 0 && d < ahead;
          }).length;
          if (passed >= 2) reach.passesTwoOrMore += 1;
        }
      }
      reach.slingshots += state.cars.reduce((sum, c) => sum + (c.slingshots ?? 0), 0);
      reach.lockups += state.cars.reduce((sum, c) => sum + (c.lockups ?? 0), 0);
    }
  }
  return reach;
}

export function pct(n: number, of: number): number {
  return of === 0 ? 0 : (100 * n) / of;
}
