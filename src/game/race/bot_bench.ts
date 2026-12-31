// Headless, deterministic bot races used by tools/bot_bench.ts and the bot tests.
// One policy per grid slot; rotating the line-up gives every policy every grid slot (and every
// starting tire), so pole position and the default setups are not a bias. Each race has a seed
// (it decides the bots' personalities); results can be cut by policy, personality or grid slot.
import { COMPOUNDS, PIT_LANE } from '../constants';
import { must } from '../must';
import { buildPlanContext, cellsToFeeder, forwardGain, stopIsDue } from '../systems/bot_plan';
import { recommendedFuel, resourcesOf } from '../systems/resource_system';
import { trackFwd } from '../systems/track_index';
import type { CarSetup } from '../types/car';
import { getRemainingBudget } from '../systems/move_budget_system';
import type { BotPolicy } from '../systems/bot_system';
import {
  gridSlots,
  personalityFor,
  personalityOf,
  type PersonalityKey
} from '../systems/bot_style';
import {
  applyAction,
  computeTargets,
  createRace,
  decideBotAction,
  getActiveCar,
  type RaceAction,
  type RaceContext,
  type RaceState
} from './race_engine';

// Scripted drivers standing in for a human who found a fixed strategy: always the inner lane,
// and either the even spend 9-8-8-8-7 or the biggest move it can make ("greedy", "polite" when it never pushes past).
type ScriptedPolicy = 'scripted' | 'greedy' | 'polite';
export type BenchPolicy = BotPolicy | ScriptedPolicy;
const SCRIPT = [9, 8, 8, 8, 7];

interface BenchFinisher {
  policy: BenchPolicy;
  // 0-based seat in the line-up (carId - 1).
  slot: number;
  // 0-based starting grid slot the seed gave it (0 = pole).
  grid: number;
  // Personality of a bot (null for the autopilot and the scripted drivers).
  style: PersonalityKey | null;
  // 1-based finishing place.
  place: number;
  // Turns the car played to cover the distance (the pit stop and the skips included), less the part of the last
  // turn it did not need: it crossed the line `overshoot` cells in, of a move of `moveSpend`. A fraction, so that
  // a 2.5% pace difference shows in a race of 11 turns.
  moves: number;
  tally: BenchTally;
}

// What a car did about its tires and tank over a race (#289).
interface BenchTally {
  // Times the car went in (a pass early included, #297), and times it drove by with a stop due (`stopIsDue`, read before
  // the move).
  stopsTaken: number;
  stopsMissed: number;
  emptyTank: number; // turns begun on an empty tank
  emptyTires: number; // turns begun on empty tires
  lanes: [number, number, number, number]; // turns ended in each lane, the pit lane first
  // What its moves from a lane of the track to one show (#347): how many, how many of them began in a tow or changed lane,
  // and their move points.
  moves: number;
  inTow: number;
  laneChanges: number;
  spent: number;
}

interface BenchRaceResult {
  finishers: BenchFinisher[];
  // Times a car got ahead of another in the standings during the race (position swaps, not passes by lap count).
  overtakes: number;
  // Policy of each finisher, best first (index 0 won).
  order: BenchPolicy[];
  decisionMs: Partial<Record<BenchPolicy, { totalMs: number; count: number }>>;
}

interface Stat {
  races: number;
  wins: number;
  winRate: number;
  avgFinish: number;
}

interface PolicyStats extends Stat {
  // Mean turns a car of this policy needed to cover the race distance (lower is faster).
  avgMoves: number;
  decisions: number;
  meanDecisionMs: number;
}

function scriptedAction(ctx: RaceContext, state: RaceState, policy: ScriptedPolicy): RaceAction {
  const car = getActiveCar(state);
  const flatOut = policy !== 'scripted';
  const want = flatOut
    ? 99
    : Math.min(
        SCRIPT[car.moveCycle.index] ?? 7,
        getRemainingBudget(car.moveCycle, resourcesOf(state, ctx.trackIndex).cycleBudget(car))
      );
  let best: { id: string; score: number } | null = null;
  for (const [id, info] of computeTargets(ctx, state, car)) {
    if (info.isPitTrigger) continue;
    // no move but a push: turn it down, the engine lets it skip then
    if (policy === 'polite' && info.squeezePassed) continue;
    const spend = info.moveSpend ?? info.distance;
    // inwards is better: 50 for lane 1, 25 for lane 2 (so it works its way in from the outer lane)
    const inner = Math.max(0, 4 - must(ctx.cellMap.get(id), 'target cell').laneIndex) * 25 - 25;
    const score =
      (flatOut ? spend * 10 : -Math.abs(Math.min(want, 9) - spend) * 10) +
      inner +
      info.distance * 0.1;
    if (!best || score > best.score) best = { id, score };
  }
  if (best) return { type: 'move', targetCellId: best.id };
  // Only pit boxes reachable (it never plans a stop, but a skip would be rejected): take the box.
  const [id, info] = [...computeTargets(ctx, state, car)][0] ?? [];
  return id && !info?.squeezePassed
    ? {
        type: 'pit',
        targetCellId: id,
        setup: { compound: 'hard', psi: { fl: 32, fr: 32, rl: 32, rr: 32 }, wing: 'medium' }
      }
    : { type: 'skip' };
}

// Plays until every car has covered the distance; the order cars cross the line is the finishing
// order (not a snapshot of the field when the winner finishes). A finished car leaves the track.
// `styles` forces a personality per slot (the seed decides otherwise).
export function playBenchRace(
  ctx: RaceContext,
  policies: BenchPolicy[],
  laps: number,
  seed = 0,
  styles?: Array<PersonalityKey | undefined>,
  // Forces a car's setup after the grid setup the bots made (by slot), to sweep compounds and wings.
  setups?: Array<CarSetup | undefined>
): BenchRaceResult {
  const isScripted = (p: BenchPolicy) => p === 'scripted' || p === 'greedy' || p === 'polite';
  const state = createRace(
    ctx,
    policies.map((policy, i) => ({
      isBot: !isScripted(policy),
      ownerId: `BOT${i + 1}`,
      style: styles?.[i]
    })),
    laps,
    seed
  );
  setups?.forEach((setup, slot) => {
    if (setup) resourcesOf(state, ctx.trackIndex).gridSetup(must(state.cars[slot], 'car'), setup);
  });
  const turnsPlayed = new Map<number, number>();
  const decisionMs: BenchRaceResult['decisionMs'] = {};
  const finishers: BenchFinisher[] = [];
  const styleOf = (carId: number) => {
    const forced = styles?.[carId - 1];
    return forced ? personalityFor(forced) : personalityOf(seed, carId);
  };
  const plan = buildPlanContext(ctx.trackIndex, laps, resourcesOf(state, ctx.trackIndex));
  const tallies = policies.map((): BenchTally => ({
    stopsTaken: 0,
    stopsMissed: 0,
    emptyTank: 0,
    emptyTires: 0,
    lanes: [0, 0, 0, 0],
    moves: 0,
    inTow: 0,
    laneChanges: 0,
    spent: 0
  }));
  let overtakes = 0;
  const spineLen = ctx.trackIndex.spineLen;
  // Cars ahead first, by laps done then place along the lap (pit cells ranked by the lane-1 cell beside them).
  const standings = () =>
    state.cars
      .map((c) => ({
        id: c.carId,
        progress:
          (c.lapCount ?? 0) * spineLen +
          trackFwd(must(ctx.cellMap.get(c.cellId), 'cell of a car'), ctx.trackIndex.lane1FwdByZone)
      }))
      .sort((a, b) => b.progress - a.progress || a.id - b.id)
      .map((c) => c.id);
  let before = standings();
  const maxTurns = laps * 400 * policies.length;
  for (let turn = 0; turn < maxTurns && state.cars.length > 0; turn += 1) {
    const car = getActiveCar(state);
    const policy = must(policies[car.carId - 1], 'policy of the active car');
    const t0 = performance.now();
    const action = isScripted(policy)
      ? scriptedAction(ctx, state, policy as ScriptedPolicy)
      : decideBotAction(ctx, state, policy as BotPolicy).action;
    const stat = (decisionMs[policy] ??= { totalMs: 0, count: 0 });
    stat.totalMs += performance.now() - t0;
    stat.count += 1;
    turnsPlayed.set(car.carId, (turnsPlayed.get(car.carId) ?? 0) + 1);
    const tally = must(tallies[car.carId - 1], 'tally of the active car');
    const from = must(ctx.cellMap.get(car.cellId), 'cell of the active car');
    if (car.fuel === 0) tally.emptyTank += 1;
    if (car.tire === 0) tally.emptyTires += 1;
    const style = policy === 'easy' || policy === 'normal' ? styleOf(car.carId) : undefined;
    const due =
      from.laneIndex !== PIT_LANE && stopIsDue(car, from, { ...plan, ...(style && { style }) });
    const inTow = (car.draftTurns ?? 0) >= 1;
    const applied = applyAction(ctx, state, action);
    const to = must(ctx.cellMap.get(car.cellId), 'cell the car ended on');
    if (to.laneIndex in tally.lanes) tally.lanes[to.laneIndex as 0 | 1 | 2 | 3] += 1;
    if (from.laneIndex !== PIT_LANE && to.laneIndex === PIT_LANE) tally.stopsTaken += 1;
    else if (
      due &&
      forwardGain(from, to, 0, plan) > must(cellsToFeeder(from, plan), 'cells to the feeder')
    ) {
      tally.stopsMissed += 1;
    }
    if (applied.ok) {
      if (action.type === 'move' && from.laneIndex !== PIT_LANE && to.laneIndex !== PIT_LANE) {
        tally.moves += 1;
        if (inTow) tally.inTow += 1;
        if (to.laneIndex !== from.laneIndex) tally.laneChanges += 1;
        tally.spent += applied.moveSpend;
      }
      // Pairs whose order flipped since the last turn: the mover got ahead of each car it passed.
      const after = standings();
      const rank = new Map(after.map((id, i) => [id, i]));
      for (let i = 0; i < before.length; i += 1) {
        for (let j = i + 1; j < before.length; j += 1) {
          const a = rank.get(must(before[i], 'car id'));
          const b = rank.get(must(before[j], 'car id'));
          if (a !== undefined && b !== undefined && a > b) overtakes += 1;
        }
      }
      before = after;
    }
    if (!applied.ok) {
      throw new Error(
        `bench: ${policy} action rejected (${applied.reason} ${JSON.stringify(action)})`
      );
    }
    if (state.winnerCarId !== null) {
      const finished = state.winnerCarId;
      const p = must(policies[finished - 1], 'policy of the winner');
      finishers.push({
        policy: p,
        slot: finished - 1,
        grid: must(gridSlots(seed, policies.length)[finished - 1], 'grid slot of the winner'),
        style:
          isScripted(p) || p === 'autopilot'
            ? null
            : p === 'hard'
              ? 'adaptive'
              : styleOf(finished).key,
        place: finishers.length + 1,
        tally: must(tallies[finished - 1], 'tally of the winner'),
        moves:
          (turnsPlayed.get(finished) ?? 0) - overshootOf(ctx, state, finished, applied.moveSpend)
      });
      // Drop the finisher; the next car in the turn order is the one that was about to play.
      const at = state.turn.order.indexOf(finished);
      state.turn.order.splice(at, 1);
      state.turn.index = state.turn.order.length > 0 ? at % state.turn.order.length : 0;
      state.cars = state.cars.filter((c) => c.carId !== finished);
      state.winnerCarId = null;
    }
  }
  if (finishers.length !== policies.length) throw new Error('bench: race did not finish');
  return { finishers, order: finishers.map((f) => f.policy), decisionMs, overtakes };
}

function overshootOf(ctx: RaceContext, state: RaceState, carId: number, moveSpend: number): number {
  const car = must(
    state.cars.find((c) => c.carId === carId),
    'car'
  );
  const cell = must(ctx.cellMap.get(car.cellId), 'cell of the car');
  // Cells past the line when the last turn ended; a rear-row start (negative) or a pit-lane cell reads 0.
  const past = Math.max(0, trackFwd(cell, ctx.trackIndex.lane1FwdByZone));
  return moveSpend > 0 ? Math.min(1, past / moveSpend) : 0;
}

interface BenchOptions {
  lineup: BenchPolicy[];
  laps: number[];
  // One race per lap count x rotation x seed; default [0] (every bot "balanced").
  seeds?: number[];
  // Forced personality per line-up entry (rotates with it), instead of the seed's.
  styles?: Array<PersonalityKey | undefined>;
}

// Groups finishers by any key into win rate / average finish.
export function statsBy(
  results: BenchRaceResult[],
  key: (f: BenchFinisher) => string | null
): Map<string, Stat> {
  const sums = new Map<string, { races: number; wins: number; finishSum: number }>();
  for (const result of results) {
    for (const f of result.finishers) {
      const k = key(f);
      if (k === null) continue;
      const s = sums.get(k) ?? { races: 0, wins: 0, finishSum: 0 };
      s.races += 1;
      s.finishSum += f.place;
      if (f.place === 1) s.wins += 1;
      sums.set(k, s);
    }
  }
  return new Map(
    [...sums].map(([k, s]) => [
      k,
      { races: s.races, wins: s.wins, winRate: s.wins / s.races, avgFinish: s.finishSum / s.races }
    ])
  );
}

// Every rotation of the line-up on every lap count and seed.
export function runBench(ctx: RaceContext, { lineup, laps, seeds = [0], styles }: BenchOptions) {
  const results: BenchRaceResult[] = [];
  for (const lapCount of laps) {
    for (const seed of seeds) {
      for (let rotation = 0; rotation < lineup.length; rotation += 1) {
        const at = (slot: number) => (slot + rotation) % lineup.length;
        results.push(
          playBenchRace(
            ctx,
            lineup.map((_policy, slot) => must(lineup[at(slot)], 'policy in the line-up')),
            lapCount,
            seed,
            styles && lineup.map((_policy, slot) => styles[at(slot)])
          )
        );
      }
    }
  }
  const timing = new Map<BenchPolicy, { totalMs: number; count: number }>();
  for (const r of results) {
    for (const [policy, d] of Object.entries(r.decisionMs) as Array<
      [BenchPolicy, { totalMs: number; count: number }]
    >) {
      const t = timing.get(policy) ?? { totalMs: 0, count: 0 };
      t.totalMs += d.totalMs;
      t.count += d.count;
      timing.set(policy, t);
    }
  }
  const overtakesPerRace =
    results.reduce((sum, r) => sum + r.overtakes, 0) / Math.max(1, results.length);
  const stats = new Map<BenchPolicy, PolicyStats>();
  for (const [policy, s] of statsBy(results, (f) => f.policy)) {
    const t = must(timing.get(policy as BenchPolicy), 'timing of a policy');
    stats.set(policy as BenchPolicy, {
      ...s,
      avgMoves: t.count / s.races,
      decisions: t.count,
      meanDecisionMs: t.count > 0 ? t.totalMs / t.count : 0
    });
  }
  return { races: results.length, stats, results, overtakesPerRace };
}

// Setup sweep: how many turns car 1 needs to finish on each compound and wing, at each race length, with `cars - 1`
// Normal bots (on the grid setup they pick) around it (alone with cars = 1: no traffic, no tow, so the numbers are the
// economy of the setups and nothing else). Fewer is faster. The balance gate of the wing (issue #48):
// every wing level is the fastest at some length, and no one setup is the fastest at every length.
export interface SetupSweepRow {
  laps: number;
  // The setups swept at this length (all on the fuel a race of 8s needs).
  choices: CarSetup[];
  // Mean turns to finish, one entry per choice, in that order.
  moves: number[];
  // Index into `choices` of the fastest (the first one on a tie).
  best: number;
}

// Every compound on every wing level.
function sweepChoices(laps: number, spineLen: number): CarSetup[] {
  const fuelLoad = recommendedFuel({ raceLaps: laps, spineLen });
  return COMPOUNDS.flatMap((compound) =>
    (['medium', 'low', 'high'] as const).map((wing) => ({
      compound,
      psi: { fl: 32, fr: 32, rl: 32, rr: 32 },
      wing,
      fuelLoad
    }))
  );
}

export function setupSweep(
  ctx: RaceContext,
  { laps, seeds = [1], cars = 4 }: { laps: number[]; seeds?: number[]; cars?: number }
): SetupSweepRow[] {
  return laps.map((lapCount) => {
    const choices = sweepChoices(lapCount, ctx.trackIndex.spineLen);
    const moves = choices.map((choice) => {
      let total = 0;
      for (const seed of seeds) {
        const result = playBenchRace(
          ctx,
          Array.from({ length: cars }, () => 'normal' as const),
          lapCount,
          seed,
          undefined,
          [choice]
        );
        total += must(
          result.finishers.find((f) => f.slot === 0),
          'finisher in slot 0'
        ).moves;
      }
      return total / seeds.length;
    });
    let best = 0;
    moves.forEach((m, i) => {
      if (m < must(moves[best], 'moves of the best setup') - 1e-9) best = i;
    });
    return { laps: lapCount, choices, moves, best };
  });
}

// The gate on a sweep: which wing levels and compounds win somewhere, and whether one setup wins everywhere.
export function setupSweepGate(rows: SetupSweepRow[]) {
  const winners = rows.map((r) => must(r.choices[r.best], 'setup choice'));
  const keys = new Set(winners.map((c) => `${c.compound}/${c.wing}`));
  return {
    everyWingWinsSomewhere: new Set(winners.map((c) => c.wing)).size === 3,
    everyCompoundWinsSomewhere: new Set(winners.map((c) => c.compound)).size === COMPOUNDS.length,
    noSetupDominates: keys.size > 1,
    winners: [...keys]
  };
}
