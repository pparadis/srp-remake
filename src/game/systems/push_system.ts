// The push option (#271): 1 or 2 points over the move cap, at the risk of locking up. Pure; the engine uses it only in a
// race with the option on.
import {
  LOCKUP_SHORT,
  LOCKUP_TIRE,
  PIT_LANE,
  PUSH_BASE,
  PUSH_TIRE_FROM,
  PUSH_TIRE_STEP,
  PUSH_WORN_STEP
} from '../constants';
import { must } from '../must';
import type { ResourceRules } from '../rules/resource_rules';
import type { Car } from '../types/car';
import type { TrackCell } from '../types/track';
import { getRemainingBudget } from './move_budget_system';
import { movePath } from './move_path';
import {
  computeValidTargets,
  cornerWear,
  type MovementCostContext,
  type MovementOptions,
  type TargetInfo
} from './movement_system';
import { roundWear } from './resource_system';
import { cornerOvershoot, type TrackIndex } from './track_index';

const MOST_OVER = Math.max(...Object.keys(PUSH_BASE).map(Number));

/** The lock-up odds, in percent, of going `extra` points over the cap on `tire` percent of tire. */
export function pushRisk(extra: number, tire: number): number {
  const worn = Math.floor(Math.max(0, PUSH_TIRE_FROM - tire) / PUSH_TIRE_STEP);
  return must(PUSH_BASE[extra], 'odds of a push') + PUSH_WORN_STEP * worn;
}

/**
 * The main-lane cells only a push reaches: over the car's cap, inside its cycle budget. None from the pit lane, nor on no
 * tire or no fuel. The pit lane is never a push target, and no push goes through the cars.
 */
export function pushTargets(
  trackIndex: TrackIndex,
  car: Car,
  occupied: Set<string>,
  resources: ResourceRules,
  options: MovementOptions,
  costs: MovementCostContext
): [string, TargetInfo][] {
  const from = trackIndex.cellMap.get(car.cellId);
  if (car.tire <= 0 || car.fuel <= 0 || !from || from.laneIndex === PIT_LANE) return [];
  const cap = resources.moveCap(car);
  const left = getRemainingBudget(car.moveCycle, resources.cycleBudget(car));
  if (left <= cap) return [];
  const reached = computeValidTargets(
    trackIndex,
    car.cellId,
    occupied,
    Math.min(cap + MOST_OVER, left),
    options,
    costs
  );
  const targets: [string, TargetInfo][] = [];
  for (const [id, info] of reached) {
    const extra = (info.moveSpend ?? info.distance) - cap;
    if (extra <= 0 || trackIndex.cellMap.get(id)?.laneIndex === PIT_LANE) continue;
    targets.push([id, { ...info, push: extra, pushRisk: pushRisk(extra, car.tire) }]);
  }
  return targets;
}

/**
 * Where a push that locks up stops: LOCKUP_SHORT cells short on its way, which is free and on a main lane. It pays the
 * planned wear and a flat spot; a corner only if it still ran through it.
 */
export function lockUp(
  trackIndex: TrackIndex,
  from: TrackCell,
  target: TrackCell,
  occupied: ReadonlySet<string>,
  info: TargetInfo,
  costs: MovementCostContext
): { cell: TrackCell; info: TargetInfo } {
  const blocked = new Set(occupied);
  blocked.delete(from.id);
  const path = movePath(trackIndex, from.id, target.id, blocked);
  const id = must(path[Math.max(0, path.length - 1 - LOCKUP_SHORT)], 'cell of a lock-up');
  const cell = must(trackIndex.cellMap.get(id), 'cell of a lock-up');
  const spared = info.cornerTire
    ? info.cornerTire - roundWear(cornerWear(cornerOvershoot(trackIndex, from, cell), costs))
    : 0;
  return { cell, info: { ...info, tireCost: roundWear(info.tireCost - spared + LOCKUP_TIRE) } };
}
