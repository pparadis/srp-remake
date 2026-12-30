// The scripted drivers of `tools/measure.ts` (#371): stand-ins for a player who found a way to drive. Each one reads only
// what a player can see: the offered cells and their prices, its own car and where the other cars are.
import { must } from '../src/game/must';
import {
  computeTargets,
  decideBotAction,
  getActiveCar,
  type RaceAction,
  type RaceContext,
  type RaceState
} from '../src/game/race/race_engine';
import { buildPlanContext, cellsToFeeder, stopIsDue } from '../src/game/systems/bot_plan';
import { draftAhead } from '../src/game/systems/draft_system';
import { getRemainingBudget } from '../src/game/systems/move_budget_system';
import { resourcesOf } from '../src/game/systems/resource_system';
import type { CarSetup } from '../src/game/types/car';

export interface Driver {
  name: string;
  does: string;
  // What it starts on, from the setup the game suggests; the suggested one when absent.
  setup?: (suggested: CarSetup) => CarSetup;
  act: (ctx: RaceContext, state: RaceState) => RaceAction;
}

// Points a driver gives up to end a move in a tow (10 points are a cell), half as much again for the move that makes the
// slingshot ready.
function towWorth(points: number, draftTurns: number, slingshot: boolean): number {
  return points * (draftTurns === 1 || slingshot ? 1.5 : 1);
}

// Would a car ending its move there be in a tow?
function tucked(ctx: RaceContext, state: RaceState, cellId: string): boolean {
  const car = getActiveCar(state);
  const others = state.cars.filter((c) => c !== car).map((c) => c.cellId);
  return draftAhead(ctx.trackIndex, cellId, others) !== null;
}

// The Normal bot, which also likes a tow. `hide`: until the last lap it takes a tow whenever one is offered.
function towBot(ctx: RaceContext, state: RaceState, tow: number, hide: boolean): RaceAction {
  const car = getActiveCar(state);
  const lane = (id: string) => must(ctx.cellMap.get(id), 'cell').laneIndex;
  const decision = decideBotAction(ctx, state, 'normal');
  const { action } = decision;
  if (action.type !== 'move' || lane(car.cellId) === 0 || lane(action.targetCellId) === 0) {
    return action;
  }
  let choices = must(decision.trace, 'trace of a bot')
    .candidates.filter((c) => lane(c.cellId) !== 0)
    .map((c) => ({ ...c, tow: tucked(ctx, state, c.cellId) }));
  if (hide && (car.lapCount ?? 0) < state.raceLaps - 1 && choices.some((c) => c.tow)) {
    choices = choices.filter((c) => c.tow);
  }
  const value = (c: (typeof choices)[number]) =>
    c.score + (c.tow ? towWorth(tow, car.draftTurns ?? 0, !!c.info.slingshot) : 0);
  const best = choices.reduce((a, b) => (value(b) > value(a) ? b : a));
  return { type: 'move', targetCellId: best.cellId };
}

// A player with a fixed habit. `flatOut`: the biggest move, towards the inside. Otherwise an even share of what is left
// of the five moves, the furthest cell for the least tire (0.2 of a cell for each point of tire), plus `tow`. It stops
// when the car cannot get home without.
function habit(
  ctx: RaceContext,
  state: RaceState,
  { flatOut, tow = 0 }: { flatOut: boolean; tow?: number }
): RaceAction {
  const car = getActiveCar(state);
  const cellOf = (id: string) => must(ctx.cellMap.get(id), 'cell');
  const targets = [...computeTargets(ctx, state, car)];
  if (targets.length === 0 || car.state !== 'ACTIVE') return { type: 'skip' };
  const from = cellOf(car.cellId);
  const res = resourcesOf(state, ctx.trackIndex);
  if (from.laneIndex === 0) {
    const box = targets.find(([, info]) => info.isPitTrigger);
    if (box) return { type: 'pit', targetCellId: box[0], setup: car.setup };
    const furthest = targets.sort(([, a], [, b]) => b.distance - a.distance);
    const out = furthest.find(([id]) => cellOf(id).laneIndex !== 0) ?? must(furthest[0], 'target');
    return { type: 'move', targetCellId: out[0] };
  }
  const plan = buildPlanContext(ctx.trackIndex, state.raceLaps, res);
  const due = (car.lapCount ?? 0) < state.raceLaps - 1 && stopIsDue(car, from, plan);
  const entry = targets.find(([id]) => cellOf(id).laneIndex === 0);
  if (due && entry) return { type: 'move', targetCellId: entry[0] };
  const toFeeder = cellsToFeeder(from, plan) ?? 0;
  const share = Math.ceil(
    getRemainingBudget(car.moveCycle, res.cycleBudget(car)) /
      (car.moveCycle.spent.length - car.moveCycle.index)
  );
  let best: { id: string; score: number } | null = null;
  for (const [id, info] of targets) {
    const cell = cellOf(id);
    if (cell.laneIndex === 0) continue;
    const spend = info.moveSpend ?? info.distance;
    const len = ctx.trackIndex.spineLen;
    const gain = (cell.forwardIndex - from.forwardIndex + len) % len;
    let score = flatOut
      ? spend * 10 + Math.max(0, 4 - cell.laneIndex) * 25 - 25 + info.distance * 0.1
      : gain * 10 - Math.max(0, spend - share) * 30 - info.tireCost * 2;
    if (tow && tucked(ctx, state, id)) {
      score += towWorth(tow, car.draftTurns ?? 0, !!info.slingshot);
    }
    if (due && toFeeder > 0) {
      // line up for the pit entry: the inside lane, not past the cell it is entered from
      if (gain === toFeeder && cell.laneIndex === 1) score += 500;
      else if (gain + cell.laneIndex - 1 > toFeeder) score -= 300;
      else score += (3 - cell.laneIndex) * 20;
    }
    if (!best || score > best.score) best = { id, score };
  }
  return best ? { type: 'move', targetCellId: best.id } : { type: 'skip' };
}

export const DRIVERS: Driver[] = [
  {
    name: 'Tow hunter',
    does: 'drives like a Normal bot, and gives up half a cell to end a move in a tow',
    act: (ctx, state) => towBot(ctx, state, 5, false)
  },
  {
    name: 'Hides behind a car',
    does: 'the tow hunter, taking every tow it is offered until the last lap',
    act: (ctx, state) => towBot(ctx, state, 5, true)
  },
  {
    name: 'Saves tires',
    does: 'an even share of its points each move, on the cheapest way forward for its tires; pits when it must',
    act: (ctx, state) => habit(ctx, state, { flatOut: false })
  },
  {
    name: 'Saves tires, hunts tows',
    does: 'saves tires, and gives up a whole cell to end a move in a tow; pits when it must',
    act: (ctx, state) => habit(ctx, state, { flatOut: false, tow: 10 })
  },
  {
    name: 'Soft tires flat out',
    does: 'soft tires and the high wing, the biggest move every turn, towards the inside; pits when it must',
    setup: (suggested) => ({ ...suggested, compound: 'soft', wing: 'high' }),
    act: (ctx, state) => habit(ctx, state, { flatOut: true })
  }
];
