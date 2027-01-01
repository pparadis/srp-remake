// Race-level planning shared by the Normal and Hard bots and the HUD's advice: wear, the turns to the flag, the pit stop.
import {
  CORNER_WEAR_CELLS,
  FUEL_LOAD_MIN,
  FUEL_LOAD_STEP,
  HEAVY_FUEL,
  INNER_MAIN_LANE,
  MOVE_BUDGET,
  MOVE_CYCLE,
  NORMAL_MOVE_POINTS,
  PIT_LANE
} from '../constants';
import { must } from '../must';
import type { ResourceRules } from '../rules/resource_rules';
import type { Car, CarSetup } from '../types/car';
import type { TrackCell } from '../types/track';
import { setupFactors } from './movement_system';
import { isHeavy } from './resource_system';
import type { LaneTable } from './bend_wear';
import type { Personality } from './bot_style';
import { trackFwd, type TrackIndex } from './track_index';

// The pressures change nothing; compound, wing and fuel load are the real choice (see bestSetup).
const NEUTRAL_PSI = { fl: 32, fr: 32, rl: 32, rr: 32 } as const;
// Every grid load, the lightest first (a tie in moves goes to the lighter car: fuel above 70 costs a point of pace, and
// a tank nobody empties is only weight).
const FUEL_LOADS = Array.from(
  { length: (100 - FUEL_LOAD_MIN) / FUEL_LOAD_STEP + 1 },
  (_item, i) => FUEL_LOAD_MIN + i * FUEL_LOAD_STEP
);
// Every setup a bot picks from, in the order bestSetup breaks ties.
const SETUP_CHOICES: readonly CarSetup[] = (['medium', 'hard', 'soft'] as const).flatMap(
  (compound) =>
    (['medium', 'low', 'high'] as const).flatMap((wing) =>
      FUEL_LOADS.map((fuelLoad) => ({ compound, psi: { ...NEUTRAL_PSI }, wing, fuelLoad }))
    )
);

// What a stop costs in turns, next to the part of the lap the pit lane covers. Dearer than it is (a lone car loses about
// 4), so the bots stop later and less often than the fastest car would: #39.
const PIT_STOP_MOVES = 8;
// What each rival costs a car that waits for the last good pass of the entry, in turns: one car a round goes in. More for
// a rival that is ahead of it on this half of the lap.
const QUEUE_TURNS = { any: 0.25, ahead: 0.5 } as const;
// Kept in hand by every projection: a tank that only just fits has the car crawl for a detour. Worn tires only slow it.
const FUEL_MARGIN = 1.1;
const TIRE_MARGIN = 1.04;
// Part of a lap of fuel a setup needs on top to reach a stop: the entry can be taken.
const SPARE_LAP = 0.5;
// Nothing below a 7 wears less per cell, so no car gains by slowing down more.
const SLOWEST_SIZE = 7;

export interface BotPlanContext {
  raceLaps: number;
  // The race's tire, fuel and move-size rules: the wear math below asks them.
  resources: ResourceRules;
  spineLen: number;
  // Lane-1 forwardIndex per zone: pit cells are ranked by the main-lane cell beside them.
  lane1FwdByZone: Map<number, number>;
  // Where the lap wears the tires (#297): the wear from the line to each lane-1 cell, in average cells, so that the
  // whole lap is `spineLen` of them and a bend is longer than it looks.
  tireLap: readonly number[];
  // forwardIndex of the lane-1 cell that leads into PIT_ENTRY (the only place a stop can start).
  feederFwd: number | null;
  // Each cell's lap position, and the corners when the race has the option on (#267): the Normal bot lands for them.
  lapPos?: TrackIndex['lapPos'];
  corners?: TrackIndex['corners'];
  // Lane-1 place of the pit exit (0 without a pit lane).
  exitFwd: number;
  // Who is driving and what it sees; absent in the HUD advice and in unit tests (neutral bot).
  style?: Personality;
  // Hard: also reads the field (see HARD_ADAPT).
  adapt?: boolean;
  // Race seed, for Easy's dice.
  seed?: number;
  // The other cars on the main lanes (one in the pit lane is no rival to pass, queue behind or block).
  rivals?: RivalView[];
}

interface RivalView {
  fwd: number;
  lane: number;
}

const tireLaps = new WeakMap<TrackIndex, readonly number[]>();
function tireLapOf({ track, bendFactor, spineLen }: TrackIndex): readonly number[] {
  const factors = track.cells
    .filter((c) => c.laneIndex === INNER_MAIN_LANE)
    .sort((a, b) => a.forwardIndex - b.forwardIndex)
    .map((c) => bendFactor.get(c.id) ?? 1);
  const scale = spineLen / factors.reduce((sum, f) => sum + f, 0);
  let worn = 0;
  // A car standing on the line has paid for that cell.
  return factors.map((f, i) => (i === 0 ? 0 : (worn += f * scale)));
}

const pitCache = new WeakMap<TrackIndex, Pick<BotPlanContext, 'feederFwd' | 'exitFwd'>>();

export function buildPlanContext(
  trackIndex: TrackIndex,
  raceLaps: number,
  resources: ResourceRules
): BotPlanContext {
  let pit = pitCache.get(trackIndex);
  if (!pit) {
    pit = { feederFwd: null, exitFwd: 0 };
    for (const cell of trackIndex.cellMap.values()) {
      if (cell.tags?.includes('PIT_EXIT')) pit.exitFwd = trackFwd(cell, trackIndex.lane1FwdByZone);
      if (cell.laneIndex !== 1) continue;
      const leadsToEntry = cell.next.some((id) =>
        (trackIndex.cellMap.get(id)?.tags ?? []).includes('PIT_ENTRY')
      );
      if (leadsToEntry) pit.feederFwd = cell.forwardIndex;
    }
    pitCache.set(trackIndex, pit);
  }
  let tireLap = tireLaps.get(trackIndex);
  if (!tireLap) tireLaps.set(trackIndex, (tireLap = tireLapOf(trackIndex)));
  return {
    raceLaps,
    resources,
    spineLen: trackIndex.spineLen,
    lane1FwdByZone: trackIndex.lane1FwdByZone,
    tireLap,
    lapPos: trackIndex.lapPos,
    ...pit
  };
}

/**
 * Wear per cell of progress (#268). The plan counts the middle lane's tire (a mixed race) and fuel at 1 (the tank's
 * margin covers the longer outside laps); a `lane` asks for that lane's own tire and fuel, as the stint readout does.
 */
export function wearPerCell(
  setup: CarSetup,
  resources: ResourceRules,
  lane?: keyof LaneTable
): { tire: number; fuel: number } {
  const { aeroTire, aeroFuel } = setupFactors(setup);
  const { tireRate, fuelRate } = resources.wearRates(setup);
  const tireLane = resources.laneWear.tire[lane ?? 'middle'];
  const fuelLane = lane ? resources.laneWear.fuel[lane] : 1;
  return { tire: tireRate * aeroTire * tireLane, fuel: fuelRate * aeroFuel * fuelLane };
}

export function progressOf(car: Car, cell: TrackCell, plan: BotPlanContext): number {
  return (car.lapCount ?? 0) * plan.spineLen + trackFwd(cell, plan.lane1FwdByZone);
}

// The tire wear of the lap up to a place on it, in average cells.
function tireAt(fwd: number, plan: BotPlanContext): number {
  return plan.tireLap[fwd] ?? 0;
}

function tireBetween(from: number, to: number, plan: BotPlanContext): number {
  const stretch = tireAt(to, plan) - tireAt(from, plan);
  return stretch < 0 ? stretch + plan.spineLen : stretch;
}

/** The tire wear of driving from `from` on to `to` (less than a lap) on the average lane, in average cells (#297). */
export function tireStretch(from: TrackCell, to: TrackCell, plan: BotPlanContext): number {
  const fwd = (cell: TrackCell) => trackFwd(cell, plan.lane1FwdByZone);
  return tireBetween(fwd(from), fwd(to), plan);
}

export function isFinalLap(car: Car, plan: BotPlanContext): boolean {
  return (car.lapCount ?? 0) >= plan.raceLaps - 1;
}

type Wearing = Pick<Car, 'tire' | 'fuel' | 'setup'>;

/** The move sizes a cycle of `budget` points is spent in, the larger ones first: 36 is 8,7,7,7,7 and 42 is 9,9,8,8,8. */
export function cycleSizes(budget: number): number[] {
  const base = Math.floor(budget / MOVE_CYCLE.moves);
  const larger = budget - base * MOVE_CYCLE.moves;
  return Array.from({ length: MOVE_CYCLE.moves }, (_item, i) => base + (i < larger ? 1 : 0));
}

// The moves of a cycle on average, none larger than `most`: their size and size factors.
interface CyclePace {
  size: number;
  tire: number;
  fuel: number;
}

// Kept per rules object, budget and largest move: every projection of every bot decision asks for it.
const cyclePaces = new WeakMap<ResourceRules, Map<number, CyclePace>>();
function cyclePace(
  budget: number,
  resources: ResourceRules,
  most: number = MOVE_BUDGET.baseMax
): CyclePace {
  let known = cyclePaces.get(resources);
  if (!known) cyclePaces.set(resources, (known = new Map()));
  const key = budget * 100 + most;
  let pace = known.get(key);
  if (!pace) {
    const sizes = cycleSizes(budget).map((size) => Math.min(size, most));
    const mean = (of: (size: number) => number) =>
      sizes.reduce((sum, size) => sum + of(size), 0) / sizes.length;
    pace = {
      size: mean((size) => size),
      tire: mean((size) => resources.sizeFactor(size).tire),
      fuel: mean((size) => resources.sizeFactor(size).fuel)
    };
    known.set(key, pace);
  }
  return pace;
}

/**
 * Cells of racing until the tire is down to `tireTo` or the tank is empty, at the average wear of the car's cycle and
 * without a margin. `lane` as in `wearPerCell`.
 */
export function cellsUntilEmpty(
  { tire, fuel, setup }: Wearing,
  resources: ResourceRules,
  lane?: keyof LaneTable,
  tireTo = 0
): number {
  const wear = wearPerCell(setup, resources, lane);
  const pace = cyclePace(resources.cycleBudget({ tire, fuel, setup }), resources);
  return Math.min(
    Math.max(0, tire - tireTo) / (wear.tire * pace.tire),
    fuel / (wear.fuel * pace.fuel)
  );
}

/**
 * The turns `cells` take a car on the tire and fuel it has, without a stop and with no move above `most`. It
 * slows down at every mark of the worn tires (#283) and crawls once a tire or the tank is empty. `tireCells` is the same
 * distance as the tires count it.
 */
export function driveOn(
  car: Wearing,
  cells: number,
  resources: ResourceRules,
  most: number = MOVE_BUDGET.baseMax,
  tireCells = cells
): number {
  const { setup } = car;
  const perCell = wearPerCell(setup, resources);
  const tirePerCell = (perCell.tire * TIRE_MARGIN * tireCells) / Math.max(1, cells);
  const fuelPerCell = perCell.fuel * FUEL_MARGIN;
  let { tire, fuel } = car;
  let left = cells;
  let turns = 0;
  // One stretch at a time, up to the next change of pace: a mark, a tank that is no longer heavy, an empty one.
  while (left > 1e-9) {
    const now = { tire, fuel, setup };
    const cap = Math.min(most, resources.moveCap(now));
    const pace = cyclePace(resources.cycleBudget(now), resources, cap);
    let tireMark = 0;
    for (const { below } of resources.wornTires) if (below < tire) tireMark = below;
    const fuelMark = isHeavy(now) ? HEAVY_FUEL : 0;
    const tireRate = tirePerCell * pace.tire;
    const fuelRate = fuelPerCell * pace.fuel;
    const run = Math.min(
      left,
      tire > 0 ? (tire - tireMark) / tireRate : Infinity,
      fuel > 0 ? (fuel - fuelMark) / fuelRate : Infinity
    );
    turns += run / pace.size;
    left -= run;
    tire -= run * tireRate;
    fuel -= run * fuelRate;
    // A mark that ended the stretch is passed, whatever the rounding says.
    if (tire - tireMark < 1e-6) tire = Math.max(0, tireMark - 1e-6);
    if (fuel - fuelMark < 1e-6) fuel = fuelMark;
  }
  return turns;
}

/** The largest move size that brings a car over `cells` in the fewest turns without a stop, and those turns (`driveOn`). */
export function fastestPace(
  car: Wearing,
  cells: number,
  resources: ResourceRules,
  tireCells = cells
): { size: number; turns: number } {
  const cap = resources.moveCap(car);
  let best = { size: cap, turns: Infinity };
  for (let size: number = MOVE_BUDGET.baseMax; size >= SLOWEST_SIZE; size -= 1) {
    const turns = driveOn(car, cells, resources, size, tireCells);
    if (turns < best.turns - 1e-9) best = { size: Math.min(size, cap), turns };
  }
  return best;
}

// Cells of the lap the pit lane covers.
function pitLaneSpan({ feederFwd, exitFwd, spineLen }: BotPlanContext): number {
  return feederFwd === null ? 0 : (exitFwd - feederFwd + spineLen) % spineLen;
}

// The turns a stop takes, from the entry to the exit.
function stopTurns(plan: BotPlanContext): number {
  return PIT_STOP_MOVES + pitLaneSpan(plan) / NORMAL_MOVE_POINTS;
}

// The turns to the flag, `cells` away, for a car that drives flat out to the pit entry `toEntry` cells on, stops there and
// takes the best setup for the rest. Infinity when that is on the final lap, or when it cannot beat `limit`.
function turnsWithStop(
  car: Wearing,
  toEntry: number,
  cells: number,
  plan: BotPlanContext,
  tireToEntry = toEntry,
  limit = Infinity
): number {
  if (cells - toEntry <= plan.spineLen) return Infinity;
  const most = MOVE_BUDGET.baseMax;
  const turns = driveOn(car, toEntry, plan.resources, most, tireToEntry) + stopTurns(plan);
  const left = cells - toEntry - pitLaneSpan(plan);
  if (turns + left / most >= limit) return Infinity;
  // The fuel still in the tank at the stop is not counted: every amount of it would be a search of its own.
  return turns + bestPlan(left, plan).turns;
}

/**
 * The turns a car set up with `setup` takes to the flag, `cells` away: without a stop or with one at the best pass of the
 * pit entry (and more after it), whichever is fewer. The flag is on the start line, so `cells` says where on the lap it is.
 */
export function projectedMoves(
  setup: CarSetup,
  cells: number,
  plan: BotPlanContext,
  carFuel = 0
): number {
  const { resources, spineLen, feederFwd } = plan;
  const car = servicedCar({ tire: 0, fuel: carFuel, setup }, setup, resources);
  let fewest = fastestPace(car, cells, resources).turns;
  if (feederFwd === null) return fewest;
  const spare = SPARE_LAP * spineLen * wearPerCell(setup, resources).fuel;
  const toStop = { ...car, fuel: Math.max(0, car.fuel - spare) };
  const reach = cellsUntilEmpty(toStop, resources);
  for (let pass = (cells + feederFwd) % spineLen; pass < cells; pass += spineLen) {
    fewest = Math.min(fewest, turnsWithStop(toStop, pass, cells, plan, pass, fewest));
    // A pass after this one is only reached crawling.
    if (pass > reach) break;
  }
  return fewest;
}

interface SetupPlan {
  setup: CarSetup;
  turns: number;
}

// The setup that finishes `cells` of racing soonest from fresh tires and its fuel load, and the turns it takes. Every
// choice is projected (117 of them) and the Hard bot asks for every rival of every candidate: answers are kept per rules
// object (one per track), per whole cell and per step of fuel.
const bestPlans = new WeakMap<ResourceRules, Map<number, SetupPlan>>();
function bestPlan(cells: number, plan: BotPlanContext, carFuel = 0): SetupPlan {
  let known = bestPlans.get(plan.resources);
  if (!known) bestPlans.set(plan.resources, (known = new Map()));
  const whole = Math.max(0, Math.round(cells));
  // Every load fills the tank to the lightest one at least, so less than that in it changes nothing.
  const fuel = carFuel <= FUEL_LOAD_MIN ? 0 : Math.round(carFuel / FUEL_LOAD_STEP) * FUEL_LOAD_STEP;
  const key = whole * 1000 + fuel;
  let best = known.get(key);
  if (!best) {
    for (const setup of SETUP_CHOICES) {
      const turns = projectedMoves(setup, whole, plan, fuel);
      if (!best || turns < best.turns - 1e-9) best = { setup, turns };
    }
    known.set(key, (best = must(best, 'setup choice')));
  }
  return best;
}

/** The best setup for `cells` of racing; `carFuel` is what the tank holds when it is fitted (a stop never empties it). */
export function bestSetup(cells: number, plan: BotPlanContext, carFuel = 0): CarSetup {
  return structuredClone(bestPlan(cells, plan, carFuel).setup);
}

// The cells from the pit exit to the flag for a car in the pit lane or on its way in. Counted from where the car stands,
// never from its box: that can be past the start line, which its lap count has not seen yet. So every box gives the same
// answer.
function fromPitExit(car: Car, cell: TrackCell, plan: BotPlanContext): number {
  const { raceLaps, spineLen, exitFwd } = plan;
  const toExit = (exitFwd - trackFwd(cell, plan.lane1FwdByZone) + spineLen) % spineLen;
  return Math.max(0, raceLaps * spineLen - progressOf(car, cell, plan) - toExit);
}

// The setup a stop should service with: the best one from the pit exit to the flag, as the pit lane wears nothing.
export function pitSetupFor(
  car: Car,
  cellMap: Map<string, TrackCell>,
  plan: BotPlanContext
): CarSetup {
  const cell = must(cellMap.get(car.cellId), 'cell of the car');
  return bestSetup(fromPitExit(car, cell, plan), plan, car.fuel);
}

/**
 * What the car holds after a stop that fits `setup`: fresh tires and the tank topped up to the fuel load. A projection
 * to read from: it shares `setup` with the caller (a copy per projection is slow).
 */
export function servicedCar(car: Wearing, setup: CarSetup, resources: ResourceRules): Wearing {
  const serviced = { tire: car.tire, fuel: car.fuel, setup: car.setup };
  resources.pitService(serviced, setup);
  return serviced;
}

// Cells from the car to the pit-entry feeder cell on lane 1, or null when it cannot enter.
export function cellsToFeeder(cell: TrackCell, plan: BotPlanContext): number | null {
  if (plan.feederFwd === null) return null;
  return (plan.feederFwd - cell.forwardIndex + plan.spineLen) % plan.spineLen;
}

/** The turns to the flag of a car on the track, on the tire and fuel it has. */
interface TurnsLeft {
  /** With a stop at the next pass of the pit entry (Infinity when it can take none there). */
  now: number;
  /** With a stop at the best pass after that one. */
  later: number;
  /** Without a stop. */
  never: number;
}

// One bot decision asks for the same car several times, and Hard plays five rounds of decisions.
const leftMemo = new WeakMap<BotPlanContext, Map<string, TurnsLeft>>();

export function turnsLeft(car: Car, cell: TrackCell, plan: BotPlanContext): TurnsLeft {
  let memo = leftMemo.get(plan);
  if (!memo) leftMemo.set(plan, (memo = new Map()));
  const key = `${car.tire}|${car.fuel}|${cell.id}|${car.lapCount}|${car.pitServiced}|${car.setup.compound}|${car.setup.wing}`;
  let left = memo.get(key);
  if (!left) memo.set(key, (left = projectTurnsLeft(car, cell, plan)));
  return left;
}

function projectTurnsLeft(car: Car, cell: TrackCell, plan: BotPlanContext): TurnsLeft {
  const { spineLen, feederFwd } = plan;
  const fwd = trackFwd(cell, plan.lane1FwdByZone);
  const laps = (plan.raceLaps - (car.lapCount ?? 0)) * spineLen;
  const cells = laps - fwd;
  const never = fastestPace(car, cells, plan.resources, laps - tireAt(fwd, plan)).turns;
  const left = { now: Infinity, later: Infinity, never };
  if (feederFwd === null || car.pitServiced || isFinalLap(car, plan)) return left;
  const toEntry = (feederFwd - fwd + spineLen) % spineLen;
  const tireToEntry = tireBetween(fwd, feederFwd, plan);
  left.now = turnsWithStop(car, toEntry, cells, plan, tireToEntry);
  for (let more = spineLen; toEntry + more < cells; more += spineLen) {
    const turns = turnsWithStop(car, toEntry + more, cells, plan, tireToEntry + more, left.later);
    left.later = Math.min(left.later, turns);
  }
  return left;
}

/**
 * The racing left to the flag in cells of 8 a turn, with what worn tires, an empty tank and the best stop cost: what a
 * position is worth to the bots. In the pit lane too, before and after the service.
 */
export function cellsToFlag(car: Car, cell: TrackCell, plan: BotPlanContext): number {
  let turns: number;
  if (cell.laneIndex === PIT_LANE) {
    const cells = fromPitExit(car, cell, plan);
    const lane = pitLaneSpan(plan);
    const toExit =
      (plan.exitFwd - trackFwd(cell, plan.lane1FwdByZone) + plan.spineLen) % plan.spineLen;
    const rest = car.pitServiced
      ? projectedMoves(car.setup, cells, plan, car.fuel)
      : bestPlan(cells, plan, car.fuel).turns;
    turns = rest + (lane > 0 ? (stopTurns(plan) * Math.min(lane, toExit)) / lane : 0);
  } else {
    const { now, later, never } = turnsLeft(car, cell, plan);
    turns = Math.min(now, later, never);
  }
  return turns * NORMAL_MOVE_POINTS;
}

// True when a stop at the pit entry the car comes to next brings it to the flag no later than a stop at any pass after it,
// the queue there counted, and sooner than none. `early` counts the whole field in that queue: good for a car that lands
// on the entry anyway, not a reason to steer for it.
export function stopIsDue(car: Car, cell: TrackCell, plan: BotPlanContext, early = false): boolean {
  const { now, later, never } = turnsLeft(car, cell, plan);
  if (now === Infinity) return false;
  const { rivals = [], spineLen } = plan;
  if (now >= never) return false;
  // On the way to the line from the rows behind it nobody needs a stop yet.
  if ((car.lapCount ?? 0) < 0) return now <= later;
  const fwd = trackFwd(cell, plan.lane1FwdByZone);
  const ahead = rivals.filter((r) => {
    const gap = (r.fwd - fwd + spineLen) % spineLen;
    return gap > 0 && gap < spineLen / 2;
  }).length;
  const queue = QUEUE_TURNS.ahead * ahead + (early ? QUEUE_TURNS.any * rivals.length : 0);
  return now <= later + queue;
}

/**
 * What landing on `cell` costs at the next corner (#267): a next move of `pace` either stops in it, losing the cells
 * beyond, ten points each, or runs through and wears the tires, whichever is cheaper.
 */
export function cornerApproachCost(
  cell: TrackCell,
  pace: number,
  setup: CarSetup,
  tireWeight: number,
  plan: BotPlanContext
): number {
  const pos = plan.lapPos?.get(cell.id) ?? cell.forwardIndex;
  const ahead = (to: number) => (to - pos + plan.spineLen) % plan.spineLen;
  const wear =
    CORNER_WEAR_CELLS * plan.resources.wearRates(setup).tireRate * setupFactors(setup).aeroTire;
  for (const { from, to } of plan.corners ?? []) {
    const entry = ahead(from);
    const over = pace - ahead(to);
    if (entry > 0 && entry <= ahead(to) && over > 0) return over * Math.min(10, wear * tireWeight);
  }
  return 0;
}

// Progress a move makes along the track. Outer lanes have cells that share a forwardIndex, so
// `distance` (cells walked, and what the move budget charges) over-counts progress there.
export function forwardGain(
  from: TrackCell | undefined,
  to: TrackCell | undefined,
  distance: number,
  plan: BotPlanContext | undefined
): number {
  if (!from || !to || !plan || from.laneIndex === PIT_LANE || to.laneIndex === PIT_LANE) {
    return distance;
  }
  return (to.forwardIndex - from.forwardIndex + plan.spineLen) % plan.spineLen;
}

// Points of score one unit of tire or fuel is worth: 1 normally, but one that costs the car cells before the flag or its
// stop (a worn tire, #283, or the crawl on an empty one) is worth those cells, ten points each.
export function resourceWeights(
  car: Car,
  cell: TrackCell,
  plan: BotPlanContext
): { tire: number; fuel: number } {
  const all = cellsToFlag(car, cell, plan);
  const worth = (without: Partial<Car>) =>
    Math.max(1, 10 * (cellsToFlag({ ...car, ...without }, cell, plan) - all));
  return {
    tire: worth({ tire: Math.max(0, car.tire - 1) }),
    fuel: worth({ fuel: Math.max(0, car.fuel - 1) })
  };
}

/**
 * The largest move size this car should play now: the one that brings it to the flag soonest. A car that gains by a stop
 * and can still take one runs flat out to it.
 */
export function sustainablePace(car: Car, cell: TrackCell, plan: BotPlanContext): number {
  const cap = plan.resources.moveCap(car);
  const fwd = trackFwd(cell, plan.lane1FwdByZone);
  const laps = (plan.raceLaps - (car.lapCount ?? 0)) * plan.spineLen;
  if (laps - fwd <= 0) return cap;
  const { now, later, never } = turnsLeft(car, cell, plan);
  if (Math.min(now, later) < never) return cap;
  const tireCells = laps - tireAt(fwd, plan);
  return fastestPace(car, laps - fwd, plan.resources, tireCells).size;
}
