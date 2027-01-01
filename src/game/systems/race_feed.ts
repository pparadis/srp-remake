// The race feed (#92): what the cars did between two race states, as lines for the HUD. Pure, no Phaser; solo calls
// it after each action and online after each server state, so both say the same things. It reads the difference
// between the states, so a state that carries several turns is said once, as one change.
import { computeTargets, type RaceContext, type RaceState } from '../race/race_engine';
import { LOCKUP_SHORT, WORN_TIRES } from '../constants';
import { must } from '../must';
import type { Car } from '../types/car';
import { lapInProgress } from './lap_progress';
import { rankPosition } from './track_index';

function sameSetup(a: Car['setup'], b: Car['setup']): boolean {
  return (
    a.compound === b.compound &&
    a.wing === b.wing &&
    a.fuelLoad === b.fuelLoad &&
    a.psi.fl === b.psi.fl &&
    a.psi.fr === b.psi.fr &&
    a.psi.rl === b.psi.rl &&
    a.psi.rr === b.psi.rr
  );
}

export type FeedKind = 'move' | 'pass' | 'lap' | 'pit' | 'warn' | 'finish' | 'info';

export interface FeedLine {
  text: string;
  kind: FeedKind;
  /** The car the line is about (the HUD marks the local player's own). */
  carId?: number;
}

/** Below this the tires or the fuel are "low" (the HUD's crit level). */
const LOW_PERCENT = { tire: WORN_TIRES[0].below, fuel: 20 } as const;

/** The cars whose cell differs, in the order they moved in: turn order, starting with the car on turn in `before`. */
export function carsMovedInOrder(before: RaceState, after: RaceState): Car[] {
  const { order, index } = before.turn;
  const rank = (carId: number) => {
    const at = order.indexOf(carId);
    return at < 0 ? order.length : (at - index + order.length) % order.length;
  };
  return after.cars
    .filter((car) => before.cars.find((c) => c.carId === car.carId)?.cellId !== car.cellId)
    .sort((a, b) => rank(a.carId) - rank(b.carId));
}

/** Cells from the start line, as the standings measure them. */
function progressIn({ cellMap, trackIndex }: RaceContext, car: Car): number {
  return (
    (car.lapCount ?? 0) * trackIndex.spineLen +
    rankPosition(trackIndex, must(cellMap.get(car.cellId), 'cell of a car'))
  );
}

/** What a pass is, everywhere: the cars of `after` that `car` (one of them) was behind in `before` and is now ahead of. */
export function passedBy(ctx: RaceContext, before: RaceState, after: RaceState, car: Car): Car[] {
  const was = (c: Car) =>
    must(
      before.cars.find((b) => b.carId === c.carId),
      'car in the earlier state'
    );
  return after.cars.filter(
    (c) =>
      c !== car &&
      progressIn(ctx, was(c)) > progressIn(ctx, was(car)) &&
      progressIn(ctx, c) < progressIn(ctx, car)
  );
}

export function feedLines(
  ctx: RaceContext,
  before: RaceState,
  after: RaceState,
  name: (car: Car) => string
): FeedLine[] {
  const { cellMap } = ctx;
  const lines: FeedLine[] = [];
  const say = (kind: FeedKind, car: Car, text: string) =>
    lines.push({ kind, carId: car.carId, text });
  const progress = (car: Car) => progressIn(ctx, car);
  const place = (state: RaceState, car: Car) =>
    1 + state.cars.filter((c) => progress(c) > progress(car)).length;
  const was = (car: Car) => before.cars.find((c) => c.carId === car.carId);
  const onTurn = before.cars.find((c) => c.carId === before.turn.order[before.turn.index]);
  const turnPassed =
    after.winnerCarId !== before.winnerCarId || after.turn.index !== before.turn.index;

  for (const car of carsMovedInOrder(before, after)) {
    const prev = was(car);
    if (!prev) continue;
    const from = must(cellMap.get(prev.cellId), 'cell a car moved from');
    const to = must(cellMap.get(car.cellId), 'cell a car moved to');
    const label = name(car);
    if (car.tire > prev.tire || car.fuel > prev.fuel) {
      // A stop tops the tank up to the fuel load (and never takes fuel away), so it says how far.
      const tank = `refuelled to ${Math.round(car.fuel)}%`;
      say(
        'pit',
        car,
        `${label} pits: ${car.setup.compound} tires, ${car.setup.wing} wing, ${tank}`
      );
    } else {
      const cells = Math.round(progress(car) - progress(prev));
      const lane =
        from.laneIndex !== to.laneIndex ? `lane ${from.laneIndex} → ${to.laneIndex}` : '';
      const lockedUp = (car.lockups ?? 0) > (prev.lockups ?? 0);
      const pushed =
        !lockedUp &&
        prev === onTurn &&
        computeTargets(ctx, before, prev).get(car.cellId)?.squeezePassed;
      const slingshot = (car.slingshots ?? 0) > (prev.slingshots ?? 0);
      const push = pushed ? `push past ${pushed} car${pushed > 1 ? 's' : ''}` : '';
      const how = [lane, push, slingshot ? 'slingshot' : ''].filter(Boolean);
      say('move', car, [`${label}${cells > 0 ? ` +${cells} cells` : ' moves'}`, ...how].join(', '));
      if (lockedUp) {
        say('warn', car, `${label} locked up pushing: ${LOCKUP_SHORT} cells short`);
      }
    }

    const passed = passedBy(ctx, before, after, car);
    if (passed.length > 0) {
      say(
        'pass',
        car,
        `${label} passes ${passed.map(name).join(' and ')} for P${place(after, car)}`
      );
    }

    // The rear row's first crossing (-1 to 0) only begins lap 1: silent, as everywhere (lap_progress.ts).
    const done = car.lapCount ?? 0;
    if (done > (prev.lapCount ?? 0) && done >= 1 && done < after.raceLaps) {
      const lap = lapInProgress(done, after.raceLaps);
      say(
        'lap',
        car,
        lap === after.raceLaps
          ? `${label}: final lap`
          : `${label} starts lap ${lap}/${after.raceLaps}`
      );
    }
  }

  // A grid setup is not a turn and moves nothing: the car stands where it stood with another setup.
  for (const car of after.cars) {
    const prev = was(car);
    if (!prev || car.cellId !== prev.cellId || sameSetup(car.setup, prev.setup)) continue;
    const fuel = car.setup.fuelLoad === undefined ? '' : `, ${car.setup.fuelLoad}% fuel`;
    say(
      'info',
      car,
      `${name(car)} sets up: ${car.setup.compound} tires, ${car.setup.wing} wing${fuel}`
    );
  }

  // A car that did not move on a turn that passed, with moves not to be had, skipped (a grid setup is not a turn).
  if (onTurn && turnPassed && onTurn.state === 'ACTIVE') {
    const car = must(
      after.cars.find((c) => c.carId === onTurn.carId),
      'car on turn in the later state'
    );
    if (car.cellId === onTurn.cellId) say('info', car, `${name(car)} skips (no moves)`);
  }

  // Said once: the line is the crossing of the threshold, and a pit stop (back to 100) starts it over.
  for (const car of after.cars) {
    const prev = was(car);
    if (!prev) continue;
    for (const resource of ['tire', 'fuel'] as const) {
      if (prev[resource] > 0 && car[resource] <= 0) {
        say('warn', car, `${name(car)}: out of ${resource}`);
      } else if (prev[resource] >= LOW_PERCENT[resource] && car[resource] < LOW_PERCENT[resource]) {
        say('warn', car, `${name(car)}: ${resource} ${Math.round(car[resource])}%`);
      }
    }
  }

  if (after.winnerCarId !== null && before.winnerCarId === null) {
    const winner = must(
      after.cars.find((c) => c.carId === after.winnerCarId),
      'winner'
    );
    say('finish', winner, `${name(winner)} finishes P1`);
    const rest = after.cars.filter((c) => c !== winner).sort((a, b) => progress(b) - progress(a));
    if (rest.length > 0) {
      lines.push({
        kind: 'finish',
        text: `Result: ${rest.map((c, i) => `P${i + 2} ${name(c)}`).join(', ')}`
      });
    }
  }
  return lines;
}
