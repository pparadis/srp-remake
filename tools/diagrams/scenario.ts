// A scenario is a race position: the cars where the picture puts them, built with the engine's own tools
// (createRace, the sandbox's placeCar / editCar), and read with the same entry point the game and the server use
// (computeTargets). So squeeze, pit and draft options come from the engine, and a wrong example throws.
import type { RaceOption } from '../../src/game/rules/race_options';
import {
  applyAction,
  createRace,
  computeTargets,
  createRaceContext,
  type RaceContext,
  type RaceState
} from '../../src/game/race/race_engine';
import { editCar, placeCar, setActiveCar, type CarEdit } from '../../src/game/race/sandbox';
import type { TargetInfo } from '../../src/game/systems/movement_system';
import type { Car } from '../../src/game/types/car';
import type { TrackData } from '../../src/game/types/track';

export interface Scenario {
  /** the car to play ("you") */
  start: string;
  /** the number of "you" (its pit box is that number); default 1 */
  carId?: number;
  /** "you" has had its service on this visit to the pits */
  serviced?: true;
  /** every other car, by cell */
  cars: string[];
  /** the move the picture is about */
  target: string;
  /** the bend to draw, first and last zone */
  zones: [number, number];
  /** state of "you" besides its cell (budget, draft run, lap, ...) */
  edit?: CarEdit;
  /** race options that are on */
  options?: RaceOption[];
}

export interface Position {
  ctx: RaceContext;
  state: RaceState;
  car: Car;
}

export function contextOf(track: TrackData): RaceContext {
  return createRaceContext(track);
}

/**
 * Car 1 (or `carId`) on `start` to play, one more car per entry of `cars`, all humans, seed 0. Car 1 is on soft tires, whose cap is
 * 9 points a move (the doc's "9-point cap"), and a medium wing, which changes no wear; a picture that wants another
 * setup says so in `edit`.
 */
export function positionOf(
  ctx: RaceContext,
  s: Pick<Scenario, 'start' | 'cars' | 'edit' | 'carId' | 'serviced' | 'options'>
): Position {
  const you = s.carId ?? 1;
  // the other cars take the numbers that are left, in order
  const others = Array.from({ length: s.cars.length + 1 }, (_n, i) => i + 1).filter(
    (n) => n !== you
  );
  const placed = [
    { carId: you, cell: s.start },
    ...s.cars.map((cell, i) => ({ carId: others[i]!, cell }))
  ];
  const seats = Math.max(...placed.map((p) => p.carId));
  const state = createRace(
    ctx,
    Array.from({ length: seats }, (_n, i) => ({ isBot: false, ownerId: `P${i + 1}` })),
    5,
    0,
    undefined,
    s.options
  );
  const shown = new Set(placed.map((p) => p.carId));
  state.cars = state.cars.filter((c) => shown.has(c.carId));
  state.turn.order = state.turn.order.filter((id) => shown.has(id));
  placed.forEach(({ carId, cell }) => {
    // placeCar swaps with whoever stands on the cell: every car ends on its own cell, as each cell is named once
    const refused = placeCar(ctx, state, carId, cell);
    if (refused) throw new Error(refused);
  });
  const edited = editCar(ctx, state, you, { compound: 'soft', wing: 'medium', ...s.edit });
  if (edited) throw new Error(edited);
  if (!setActiveCar(state, you)) throw new Error(`car ${you} is not in the play order`);
  const car = state.cars.find((c) => c.carId === you)!;
  if (s.serviced) car.pitServiced = true;
  return { ctx, state, car };
}

/**
 * Plays the moves with the engine's own applyAction (a pit box by the pit action, as the game does) and returns the
 * completed laps "you" has after each. Throws when the engine refuses one (a wrong example).
 */
export function playMoves(p: Position, targets: string[]): number[] {
  return targets.map((id) => {
    const isBox = (p.ctx.cellMap.get(id)!.tags ?? []).includes('PIT_BOX');
    const r = applyAction(
      p.ctx,
      p.state,
      isBox
        ? { type: 'pit', targetCellId: id, setup: p.car.setup }
        : { type: 'move', targetCellId: id }
    );
    if (!r.ok) throw new Error(`${id} was refused: ${r.reason}`);
    return p.car.lapCount ?? 0;
  });
}

/** What the engine offers "you" in this position. */
export function offeredFrom(p: Position): Map<string, TargetInfo> {
  return computeTargets(p.ctx, p.state, p.car);
}

/** The engine's entry for the scenario's target; throws when it is not offered (a wrong example). */
export function targetOf(p: Position, s: Pick<Scenario, 'start' | 'target'>): TargetInfo {
  const info = offeredFrom(p).get(s.target);
  if (!info) throw new Error(`${s.target} is not a target from ${s.start}`);
  return info;
}
