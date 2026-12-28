// Race-level planning shared by the Normal and Hard bots: wear projection and pit-stop timing.
import { FUEL_LOAD_MIN, FUEL_LOAD_STEP, INNER_MAIN_LANE, MOVE_CYCLE, PIT_LANE } from '../constants';
import { must } from '../must';
import type { ResourceRules } from '../rules/resource_rules';
import type { Car, CarSetup } from '../types/car';
import type { TrackCell } from '../types/track';
import { setupFactors } from './movement_system';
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

// A pit stop costs about this many cells of racing (#332): on the small oval 7 turns, the lost one included, cover 24
// cells of the lap instead of about 55; on the big one 6 turns cover 20 instead of about 47. The lap is not lost: the
// start line crosses the pit lane, so a lap crossed there counts.
export const PIT_LANE_CELLS = 40;
// With an empty tire or tank a car moves 4 instead of ~8 per turn, so every cell it still has to
// cover that way costs a whole cell of lost time.
const EMPTY_SLOWDOWN = 1;
const SAFETY = 0.95;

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

// A cell's place on `tireLap`: the tire wear of the lap up to there, in average cells.
function tireAt(cell: TrackCell, plan: BotPlanContext): number {
  return plan.tireLap[trackFwd(cell, plan.lane1FwdByZone)] ?? 0;
}

/** The tire wear of driving from `from` on to `to` (less than a lap) on the average lane, in average cells (#297). */
export function tireStretch(from: TrackCell, to: TrackCell, plan: BotPlanContext): number {
  const stretch = tireAt(to, plan) - tireAt(from, plan);
  return stretch < 0 ? stretch + plan.spineLen : stretch;
}

// What is left to the flag, in cells and in the average cells the tires count.
function distanceLeft(car: Car, cell: TrackCell, plan: BotPlanContext) {
  const laps = (plan.raceLaps - (car.lapCount ?? 0)) * plan.spineLen;
  return {
    cells: laps - trackFwd(cell, plan.lane1FwdByZone),
    tireCells: laps - tireAt(cell, plan)
  };
}

// How many cells from `cell` on tires last that are good for `worn` average cells: fewer with a bend right ahead.
function tireReach(worn: number, cell: TrackCell, plan: BotPlanContext): number {
  const { tireLap, spineLen } = plan;
  const fwd = trackFwd(cell, plan.lane1FwdByZone);
  const at = (i: number) => Math.floor(i / spineLen) * spineLen + (tireLap[i % spineLen] ?? 0);
  const end = at(fwd) + worn;
  let i = fwd + Math.floor(worn / spineLen) * spineLen;
  while (at(i + 1) <= end) i += 1;
  return i - fwd + (end - at(i)) / (at(i + 1) - at(i));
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

// The mean size factor of a cycle, kept per rules object and budget: every projection of every bot decision asks for it.
const cycleFactors = new WeakMap<ResourceRules, Map<number, { tire: number; fuel: number }>>();
function cycleFactor(budget: number, resources: ResourceRules): { tire: number; fuel: number } {
  let known = cycleFactors.get(resources);
  if (!known) cycleFactors.set(resources, (known = new Map()));
  let factor = known.get(budget);
  if (!factor) {
    const sizes = cycleSizes(budget);
    const mean = (kind: 'tire' | 'fuel') =>
      sizes.reduce((sum, size) => sum + resources.sizeFactor(size)[kind], 0) / sizes.length;
    known.set(budget, (factor = { tire: mean('tire'), fuel: mean('fuel') }));
  }
  return factor;
}

// Per-cell wear averaged over the moves of a cycle at this car's budget: the pace it mostly runs at.
export function expectedWearPerCell(
  car: Wearing,
  resources: ResourceRules,
  lane?: keyof LaneTable
): { tire: number; fuel: number } {
  const base = wearPerCell(car.setup, resources, lane);
  const factor = cycleFactor(resources.cycleBudget(car), resources);
  return { tire: base.tire * factor.tire, fuel: base.fuel * factor.fuel };
}

// Cells of racing left before tire or fuel hits 0; `safety` shaves the projection for planning.
export function cellsUntilEmpty(
  tire: number,
  fuel: number,
  setup: CarSetup,
  resources: ResourceRules,
  safety = SAFETY,
  lane?: keyof LaneTable
): number {
  const wear = expectedWearPerCell({ tire, fuel, setup }, resources, lane);
  return Math.min(tire / wear.tire, fuel / wear.fuel) * safety;
}

// Wear of the 8 -> 7 steps of a lap is not modelled; the pace plan keeps this much in hand.
const PACE_MARGIN = 1.02;
// Nothing below a 7 wears less per cell, so a car that cannot finish at 7 cannot finish by slowing down more.
const SLOWEST_SIZE = 7;

/**
 * The largest move size at which the car still reaches the flag (`cells` away) on the tire and fuel it has, or null
 * when even the conservative 7 falls short and the car has to stop. `reserve` is the share of the distance the driver
 * keeps in hand (negative: it counts on running low), `tireCells` the same distance as the tires count it.
 */
export function sustainableSize(
  car: Wearing,
  cells: number,
  resources: ResourceRules,
  reserve = 0,
  tireCells = cells
): number | null {
  const base = wearPerCell(car.setup, resources);
  const inHand = PACE_MARGIN * (1 + reserve);
  const tire = tireCells * inHand * base.tire;
  const fuel = cells * inHand * base.fuel;
  for (let size = resources.moveCap(car); size >= SLOWEST_SIZE; size -= 1) {
    const factor = resources.sizeFactor(size);
    if (tire * factor.tire <= car.tire && fuel * factor.fuel <= car.fuel) {
      return size;
    }
  }
  return null;
}

// What a stop costs a car in turns, measured on the setup sweep (`npx tsx tools/bot_bench.ts --setups`): the lost
// turn, the slow pit lane and the laps' worth of rhythm. PIT_LANE_CELLS (about 5 turns of racing) is what
// the stop timing is weighed with; this is what a whole race on a setup is projected with.
const PIT_STOP_MOVES = 8;

/**
 * The moves a car takes to cover `cells` by playing the pace plan, cycle by cycle. Each move is the largest size the
 * cycle budget, the cap and sustainableSize allow; a car that cannot reach the flag runs flat out and stops once its next
 * move would empty it (PIT_STOP_MOVES, then the tires are fresh and the tank is topped up to the load).
 */
export function projectedMoves(
  setup: CarSetup,
  cells: number,
  resources: ResourceRules,
  carFuel = 0
): number {
  const car = servicedCar({ tire: 0, fuel: carFuel, setup }, setup, resources);
  // With the SAFETY the stop plan keeps: a tank or a set that only just fits would have the car stop for nothing.
  const wear = wearPerCell(setup, resources);
  const base = { tire: wear.tire / SAFETY, fuel: wear.fuel / SAFETY };
  let left = cells;
  let moves = 0;
  let spent = 0;
  let inCycle = 0;
  while (left > 0 && moves < 2000) {
    const budgetLeft = Math.max(0, resources.cycleBudget(car) - spent);
    const cap = resources.moveCap(car);
    const sustain = sustainableSize(car, left, resources);
    const size = Math.max(1, Math.min(cap, budgetLeft, sustain ?? cap));
    const stopDue =
      sustain === null &&
      left > STOP_MIN_CELLS &&
      cellsUntilEmpty(car.tire, car.fuel, setup, resources, 1) < size;
    if (stopDue) {
      Object.assign(car, servicedCar(car, setup, resources));
      moves += PIT_STOP_MOVES;
      spent = 0;
      inCycle = 0;
      continue;
    }
    const walked = Math.min(size, left);
    const factor = resources.sizeFactor(size);
    car.tire = Math.max(0, car.tire - walked * base.tire * factor.tire);
    car.fuel = Math.max(0, car.fuel - walked * base.fuel * factor.fuel);
    left -= walked;
    moves += walked / size; // the last move counts for the part it needs, or a slower setup ties with a faster one
    spent += size;
    inCycle += 1;
    if (inCycle === MOVE_CYCLE.moves) {
      inCycle = 0;
      spent = 0;
    }
  }
  return moves;
}

// Too close to the flag for a stop to pay: the bots' pit lane costs more than a few cells of crawling.
const STOP_MIN_CELLS = 14;

// The compound and wing level that finish `cells` of racing soonest from fresh tires and a full tank.
// Short races want soft and Low wing, a stint that just fits wants High wing to skip a stop.
// The search plays a race per choice (117 of them) and the Hard bot asks it for every rival of every candidate: answers
// are kept per rules object (one per race length), per whole cell and per step of fuel.
const bestSetups = new WeakMap<ResourceRules, Map<string, CarSetup>>();

// `carFuel` is what the tank holds when the setup is fitted (a stop only tops up to the fuel load, never empties).
export function bestSetup(cells: number, resources: ResourceRules, carFuel = 0): CarSetup {
  let known = bestSetups.get(resources);
  if (!known) bestSetups.set(resources, (known = new Map()));
  const fuel = Math.round(carFuel / FUEL_LOAD_STEP) * FUEL_LOAD_STEP;
  const key = `${Math.round(cells)}|${fuel}`;
  const kept = known.get(key);
  if (kept) return structuredClone(kept);
  const found = searchBestSetup(Math.round(cells), resources, fuel);
  known.set(key, found);
  return structuredClone(found);
}

function searchBestSetup(cells: number, resources: ResourceRules, carFuel: number): CarSetup {
  let best = must(SETUP_CHOICES[0], 'setup choice');
  let bestMoves = projectedMoves(best, cells, resources, carFuel);
  for (const choice of SETUP_CHOICES.slice(1)) {
    const moves = projectedMoves(choice, cells, resources, carFuel);
    if (moves < bestMoves - 1e-9) {
      best = choice;
      bestMoves = moves;
    }
  }
  return structuredClone(best);
}

// The setup a stop should service with: the best one from the pit exit to the flag, as the pit lane wears nothing. Counted
// from where the car stands, never from its box: that can be past the start line, which its lap count has not seen yet. So
// every box gives the same answer.
export function pitSetupFor(
  car: Car,
  cellMap: Map<string, TrackCell>,
  plan: BotPlanContext
): CarSetup {
  const cell = must(cellMap.get(car.cellId), 'cell of the car');
  const { raceLaps, spineLen, exitFwd } = plan;
  const toExit = (exitFwd - trackFwd(cell, plan.lane1FwdByZone) + spineLen) % spineLen;
  const left = raceLaps * spineLen - progressOf(car, cell, plan) - toExit;
  return bestSetup(Math.max(0, left), plan.resources, car.fuel);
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

// Cells the car must still cover and, at the current wear, how many of them it will crawl through
// with an empty tire or tank.
export function projectShortfall(car: Car, cell: TrackCell, plan: BotPlanContext) {
  const { cells: remaining } = distanceLeft(car, cell, plan);
  const wear = expectedWearPerCell(car, plan.resources);
  const untilEmpty = Math.min(
    tireReach((car.tire / wear.tire) * SAFETY, cell, plan),
    (car.fuel / wear.fuel) * SAFETY
  );
  return { remaining, untilEmpty, shortfall: Math.max(0, remaining - untilEmpty) };
}

// Cost in full-speed cells of the empty-tire crawl, the Hard bot's resource term.
export function crawlCost(car: Car, cell: TrackCell, plan: BotPlanContext): number {
  return projectShortfall(car, cell, plan).shortfall * EMPTY_SLOWDOWN;
}

// Cells from the car to the pit-entry feeder cell on lane 1, or null when it cannot enter.
export function cellsToFeeder(cell: TrackCell, plan: BotPlanContext): number | null {
  if (plan.feederFwd === null) return null;
  return (plan.feederFwd - cell.forwardIndex + plan.spineLen) % plan.spineLen;
}

// True when this is the last pass at the pit entry that still beats crawling to the flag:
// stopping costs the pit moves (PIT_LANE_CELLS), so only races long enough to need fresh tires pay for it.
// `early` asks about the pass before that one: in time if a stop there is no slower than a stop a lap later.
export function stopIsDue(car: Car, cell: TrackCell, plan: BotPlanContext, early = false): boolean {
  if (isFinalLap(car, plan) || car.pitServiced) return false;
  const toFeeder = cellsToFeeder(cell, plan);
  if (toFeeder === null) return false;
  const { remaining, untilEmpty, shortfall } = projectShortfall(car, cell, plan);
  if (shortfall === 0) return false;
  // Pit as late as possible, but before the next pass would find the car already empty. Asked before the setup search,
  // which costs far more.
  const lap = early ? plan.spineLen : 0;
  const window = plan.spineLen + 10 + (plan.style?.pitWindow ?? 0) + lap;
  if (untilEmpty - toFeeder >= window) return false;
  const stopSetup = bestSetup(remaining - toFeeder, plan.resources, car.fuel);
  if (early) {
    const { resources } = plan;
    const atFeeder = remaining - toFeeder;
    const fuelLater = Math.max(0, car.fuel - lap * expectedWearPerCell(car, resources).fuel);
    const later = bestSetup(atFeeder - lap, resources, fuelLater);
    const now = projectedMoves(stopSetup, atFeeder, resources, car.fuel);
    const lapMoves = (lap * MOVE_CYCLE.moves) / resources.cycleBudget(car);
    const then = lapMoves + projectedMoves(later, atFeeder - lap, resources, fuelLater);
    // One car a round goes in: who waits for the last pass finds half the field in front of the entry.
    const queue = (plan.rivals?.length ?? 0) / 2;
    if (now > then + queue) return false;
  }
  const serviced = servicedCar(car, stopSetup, plan.resources);
  const fresh = cellsUntilEmpty(serviced.tire, serviced.fuel, stopSetup, plan.resources);
  const afterStop = Math.max(0, remaining - toFeeder - fresh);
  const gain =
    (shortfall - afterStop) * EMPTY_SLOWDOWN - PIT_LANE_CELLS + (plan.style?.pitGain ?? 0);
  return gain > 0;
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

// Points of score one unit of tire or fuel is worth: 1 normally, but a resource that will run out
// before the flag is worth the crawl it saves (half a cell per cell of range, ten points a cell).
export function resourceWeights(
  car: Car,
  cell: TrackCell,
  plan: BotPlanContext
): { tire: number; fuel: number } {
  const wear = expectedWearPerCell(car, plan.resources);
  const { cells, tireCells } = distanceLeft(car, cell, plan);
  const worth = (units: number, perCell: number, left: number) =>
    (units / perCell) * SAFETY < left ? Math.max(1, (10 * EMPTY_SLOWDOWN) / perCell) : 1;
  return { tire: worth(car.tire, wear.tire, tireCells), fuel: worth(car.fuel, wear.fuel, cells) };
}

/**
 * The largest move size this car should play now: the one it can keep up to the flag. A car that cannot finish even at 7
 * and can still stop runs flat out to the stop; one that cannot stop saves what it has.
 */
export function sustainablePace(car: Car, cell: TrackCell, plan: BotPlanContext): number {
  const { resources } = plan;
  const cap = resources.moveCap(car);
  const { cells, tireCells } = distanceLeft(car, cell, plan);
  if (cells <= 0) return cap;
  const size = sustainableSize(car, cells, resources, plan.style?.paceReserve ?? 0, tireCells);
  if (size !== null) return size;
  const canStop = !car.pitServiced && !isFinalLap(car, plan) && plan.feederFwd !== null;
  return canStop ? cap : Math.min(cap, SLOWEST_SIZE);
}
