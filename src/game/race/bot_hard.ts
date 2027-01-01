// Hard bot: a move cycle of lookahead with an opponent model (and the `adaptive` style, see bot_style.ts).
// For the best few candidates (by the Normal score) it plays the move on a copy of the race, plays every
// car (its own later moves too) with the Normal policy until its fifth turn from now would start, and
// scores the position it finds itself in. No runtime import of raceEngine (it passes its functions in), so
// the two modules do not form an import cycle.
import { MOVE_CYCLE } from '../constants';
import { must } from '../must';
import { resourcesOf } from '../systems/resource_system';
import {
  buildPlanContext,
  cellsToFlag,
  forwardGain,
  pitSetupFor,
  progressOf,
  type BotPlanContext
} from '../systems/bot_plan';
import type { BotDecisionTrace } from '../systems/bot_system';
import type { TargetInfo } from '../systems/movement_system';
import { getCurrentCarId } from '../systems/turn_system';
import type { Car } from '../types/car';
import type {
  ApplyResult,
  BotTurnDecision,
  RaceAction,
  RaceContext,
  RaceState
} from './race_engine';

export const HARD_CANDIDATES = 3;
// Rounds played on a copy: one whole move cycle, so that points saved or spent now have come back (#39).
const ROUNDS = MOVE_CYCLE.moves;

const RIVAL_ROLL = 50;
// Value weights of a simulated position, in cells of progress.
const VALUE = {
  win: 1e6,
  // weight of the Normal score's non-progress part (its points are a tenth of a cell)
  normalExtra: 0.1
} as const;

interface HardDeps {
  // `targets`: the active car's, already computed when its action was decided (no second search).
  applyAction(
    ctx: RaceContext,
    state: RaceState,
    action: RaceAction,
    targets: BotTurnDecision['targets']
  ): ApplyResult;
  // The Normal policy for whoever is active in `state`.
  decideNormal(ctx: RaceContext, state: RaceState): BotTurnDecision;
}

function actionFor(
  ctx: RaceContext,
  plan: BotPlanContext,
  car: Car,
  cellId: string,
  info: TargetInfo
): RaceAction {
  // Same test as the bot system: a PIT_BOX target on an unserviced car is a stop.
  return info.isPitTrigger && !car.pitServiced
    ? {
        type: 'pit',
        targetCellId: cellId,
        setup: pitSetupFor(car, ctx.cellMap, plan)
      }
    : { type: 'move', targetCellId: cellId };
}

function carById(state: RaceState, carId: number): Car {
  return must(
    state.cars.find((c) => c.carId === carId),
    'car'
  );
}

function valueOf(ctx: RaceContext, sim: RaceState, meId: number, plan: BotPlanContext): number {
  const me = carById(sim, meId);
  const myCell = must(ctx.cellMap.get(me.cellId), 'cell of the bot');
  const mine = progressOf(me, myCell, plan);
  if (sim.winnerCarId === meId) return VALUE.win + mine;
  if (sim.winnerCarId !== null) return -VALUE.win + mine;

  // The lead over the best rival in what is left to drive, the worn tires (#283) and a stop still to come counted (or Hard
  // saves what the stop replaces, #289). Blocking shows up here too.
  const rivals = sim.cars
    .filter((car) => car.carId !== meId)
    .map((car) => cellsToFlag(car, must(ctx.cellMap.get(car.cellId), 'cell of a rival'), plan));
  return (rivals.length > 0 ? Math.min(...rivals) : 0) - cellsToFlag(me, myCell, plan);
}

function simulateCycle(
  ctx: RaceContext,
  state: RaceState,
  meId: number,
  action: RaceAction,
  targets: BotTurnDecision['targets'],
  deps: HardDeps
): RaceState | null {
  const sim = structuredClone(state);
  if (!deps.applyAction(ctx, sim, action, targets).ok) return null;
  let guard = sim.cars.length * 2 * ROUNDS;
  let mine = 1;
  while (sim.winnerCarId === null && guard > 0) {
    if (getCurrentCarId(sim.turn) === meId && ++mine > ROUNDS) break;
    guard -= 1;
    const reply = deps.decideNormal(ctx, sim);
    // a fixed dice for every later push (#271): the race's real roll must not reach the decision
    const next: RaceAction =
      reply.action.type === 'move' ? { ...reply.action, roll: RIVAL_ROLL } : reply.action;
    if (!deps.applyAction(ctx, sim, next, reply.targets).ok) break;
  }
  return sim;
}

export function decideHardBotAction(
  ctx: RaceContext,
  state: RaceState,
  car: Car,
  normal: BotTurnDecision,
  deps: HardDeps
): BotTurnDecision {
  const trace = normal.trace;
  if (!trace || trace.candidates.length <= 1 || normal.action.type === 'skip') return normal;

  const plan = buildPlanContext(ctx.trackIndex, state.raceLaps, resourcesOf(state, ctx.trackIndex));
  const fromCell = ctx.cellMap.get(car.cellId);
  const top = [...trace.candidates]
    .sort((a, b) => b.score - a.score || a.cellId.localeCompare(b.cellId))
    .slice(0, HARD_CANDIDATES);

  const evaluated: BotDecisionTrace['candidates'] = [];
  let best: { cellId: string; value: number } | null = null;
  for (const candidate of top) {
    const action = actionFor(ctx, plan, car, candidate.cellId, candidate.info);
    const valueWith = (first: RaceAction): number | null => {
      const sim = simulateCycle(ctx, state, car.carId, first, normal.targets, deps);
      return sim ? valueOf(ctx, sim, car.carId, plan) : null;
    };
    let simulated: number | null;
    if (candidate.info.push && action.type === 'move') {
      // both outcomes, weighed by the odds: never the dice of the race
      const odds = (candidate.info.pushRisk ?? 0) / 100;
      const locked = valueWith({ ...action, roll: 0 });
      const clean = valueWith({ ...action, roll: 99 });
      simulated = locked === null || clean === null ? null : odds * locked + (1 - odds) * clean;
    } else {
      simulated = valueWith(action);
    }
    if (simulated === null) continue;
    // What the Normal score knows beyond progress (budget cycle, resource worth, pit plan) is
    // kept, scaled to cells; the simulation adds what only the next turns can show.
    const extra =
      candidate.score -
      forwardGain(fromCell, ctx.cellMap.get(candidate.cellId), candidate.info.distance, plan) * 10;
    const value = simulated + VALUE.normalExtra * extra;
    evaluated.push({ cellId: candidate.cellId, info: candidate.info, score: value });
    if (!best || value > best.value) best = { cellId: candidate.cellId, value };
  }
  if (!best) return normal;

  const { info } = must(
    trace.candidates.find((c) => c.cellId === best.cellId),
    'candidate chosen'
  );
  return {
    action: actionFor(ctx, plan, car, best.cellId, info),
    trace: { ...trace, candidates: evaluated, selectedCellId: best.cellId },
    targets: normal.targets
  };
}
