// Hard bot: one round of lookahead with an opponent model (and the `adaptive` style, see bot_style.ts).
// For the best few candidates (by the Normal score) it plays the move on a copy of the race, lets
// every other car answer with the Normal policy until it is this car's turn again, and scores the
// position it finds itself in. No runtime import of raceEngine (it passes its functions in), so
// the two modules do not form an import cycle.
import { PIT_LANE } from '../constants';
import { must } from '../must';
import { resourcesOf } from '../rules/versions';
import {
  buildPlanContext,
  cellsToFeeder,
  crawlCost,
  forwardGain,
  isFinalLap,
  pitSetupFor,
  PIT_LANE_CELLS,
  progressOf,
  projectShortfall,
  servicedCar,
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

export const HARD_CANDIDATES = 8;

// Value weights of a simulated position, in cells of progress.
const VALUE = {
  win: 1e6,
  // how much each cell of a rival's progress counts against us (blocking shows up here)
  rival: 0.1,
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
        setup: pitSetupFor(car, must(ctx.cellMap.get(cellId), 'pit target cell'), plan)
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

  let rivalSum = 0;
  let rivals = 0;
  for (const car of sim.cars) {
    if (car.carId === meId) continue;
    rivalSum += progressOf(car, must(ctx.cellMap.get(car.cellId), 'cell of a rival'), plan);
    rivals += 1;
  }
  const rivalTerm = rivals > 0 ? (rivalSum / rivals) * VALUE.rival : 0;
  let crawl = crawlCost(me, myCell, plan);
  const inPitLane = myCell.laneIndex === PIT_LANE;
  // v5: a stop still to come counts too, or Hard saves tires and fuel that the stop replaces (#289).
  const canStop = inPitLane || (plan.resources.laneWear !== null && !isFinalLap(me, plan));
  if (canStop && !me.pitServiced) {
    // Count the fresh tires and tank the stop gives, less the pit moves left.
    const fresh = {
      ...me,
      ...servicedCar(me, pitSetupFor(me, myCell, plan), plan.resources)
    };
    // Cells crawled on empty before the pit entry comes round.
    const late = inPitLane
      ? 0
      : Math.max(
          0,
          (cellsToFeeder(myCell, plan) ?? Infinity) - projectShortfall(me, myCell, plan).untilEmpty
        );
    crawl = Math.min(crawl, crawlCost(fresh, myCell, plan) + PIT_LANE_CELLS + late);
  }
  return mine - rivalTerm - crawl;
}

function simulateRound(
  ctx: RaceContext,
  state: RaceState,
  meId: number,
  action: RaceAction,
  targets: BotTurnDecision['targets'],
  deps: HardDeps
): RaceState | null {
  const sim = structuredClone(state);
  if (!deps.applyAction(ctx, sim, action, targets).ok) return null;
  let guard = sim.cars.length * 2;
  while (sim.winnerCarId === null && getCurrentCarId(sim.turn) !== meId && guard > 0) {
    guard -= 1;
    const reply = deps.decideNormal(ctx, sim);
    if (!deps.applyAction(ctx, sim, reply.action, reply.targets).ok) break;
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
    const sim = simulateRound(
      ctx,
      state,
      car.carId,
      actionFor(ctx, plan, car, candidate.cellId, candidate.info),
      normal.targets,
      deps
    );
    if (!sim) continue;
    // What the Normal score knows beyond progress (budget cycle, resource worth, pit plan) is
    // kept, scaled to cells; the simulation adds what only the next round can show.
    const extra =
      candidate.score -
      forwardGain(fromCell, ctx.cellMap.get(candidate.cellId), candidate.info.distance, plan) * 10;
    const value = valueOf(ctx, sim, car.carId, plan) + VALUE.normalExtra * extra;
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
