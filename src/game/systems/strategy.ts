// What the HUD tells the player about tire and fuel: stint length and pit advice. Phaser-free.
// The wear math and the stop timing are botPlan's, so the advice and the Normal bot agree.
import { MOVE_CYCLE, type Compound } from '../constants';
import type { ResourceRules } from '../rules/resource_rules';
import type { Car } from '../types/car';
import type { TrackCell } from '../types/track';
import {
  type BotPlanContext,
  cellsToFeeder,
  cellsUntilEmpty,
  isFinalLap,
  stopIsDue,
  turnsLeft
} from './bot_plan';

/** The estimate for each compound, as the setup menu lists them. */
export type PitStints = Record<Compound, StintEstimate>;

export interface StintEstimate {
  /** Cells of racing until tire or fuel reaches 0 (middle lane, no safety margin). */
  cells: number;
  /** Moves at the average a move cycle allows (40 / 5 = 8 cells). */
  moves: number;
  /** The laps of progress (lane-1 cells) a stint lasts all of it in the inside lane and all in the outside one (#268). */
  lapsInside: number;
  lapsOutside: number;
  /** Laps until the tires are worn enough to slow the car (#283); 0 when they are, or when the tank is empty first. */
  lapsToWorn: number;
}

export type PitAdvice = 'ok' | 'pit-soon' | 'pit-now' | 'no-need';

type Resources = Pick<Car, 'tire' | 'fuel' | 'setup'>;

export function stintEstimate(
  car: Resources,
  spineLen: number,
  resources: ResourceRules
): StintEstimate {
  const cells = cellsUntilEmpty(car, resources);
  const toWorn = cellsUntilEmpty(
    car,
    resources,
    undefined,
    Math.max(...resources.wornTires.map((m) => m.below))
  );
  return {
    cells,
    moves: cells / (resources.cycleBudget(car) / MOVE_CYCLE.moves),
    lapsInside: cellsUntilEmpty(car, resources, 'inner') / spineLen,
    lapsOutside: cellsUntilEmpty(car, resources, 'outer') / spineLen,
    lapsToWorn: toWorn < cells ? toWorn / spineLen : 0
  };
}

/** Cells until the car stands on the lane-1 cell next to PIT_ENTRY, null when the track has no pit. */
export function cellsToPitEntry(cell: TrackCell, plan: BotPlanContext): number | null {
  return cellsToFeeder(cell, plan);
}

/**
 * ok: no stop needed yet. pit-soon: this is the last lap that still passes the pit entry in time.
 * pit-now: the entry is within one move. no-need: already serviced, last lap (the entry is never taken
 * then) or the car can finish on what it has.
 */
export function pitAdvice(car: Car, cell: TrackCell, plan: BotPlanContext): PitAdvice {
  if (car.pitServiced || isFinalLap(car, plan)) return 'no-need';
  const toEntry = cellsToPitEntry(cell, plan);
  if (toEntry === null) return 'no-need';
  const { now, later, never } = turnsLeft(car, cell, plan);
  if (never <= Math.min(now, later)) return 'no-need';
  if (!stopIsDue(car, cell, plan)) return 'ok';
  const fullCap = plan.resources.moveCap({ tire: 100, fuel: 100, setup: car.setup });
  return toEntry < fullCap ? 'pit-now' : 'pit-soon';
}
