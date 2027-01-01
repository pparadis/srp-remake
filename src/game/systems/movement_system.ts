import type { TrackCell } from '../types/track';
import type { CarSetup } from '../types/car';
import { cornerOvershoot, DIAGONAL_MIN_GAIN, lapAhead, type TrackIndex } from './track_index';
import {
  INNER_MAIN_LANE,
  PIT_LANE,
  PIT_JOIN_PRICES,
  PIT_SPEED,
  CORNER_WEAR_CELLS,
  DRAFT_FUEL_FACTOR,
  DRAFT_TIRE_FACTOR,
  SLINGSHOT_POINTS,
  SQUEEZE_TIRE_PER_CAR,
  WING_EFFECTS
} from '../constants';
import { must } from '../must';
import { computeMoveSpend } from './move_budget_system';
import { moveFactor, roundWear } from './resource_system';

export interface TargetInfo {
  distance: number;
  moveSpend?: number;
  tireCost: number;
  fuelCost: number;
  // Set only when the route runs through a bend: the part of `tireCost` its cells cost above straight ones (#297).
  bendTire?: number;
  // Set only when the move runs through a whole corner: the part of `tireCost` its overshoot costs (#267).
  cornerTire?: number;
  isPitTrigger: boolean;
  // Set only on a push target (#271, the push option): the points over the car's cap, and its lock-up odds in percent.
  push?: number;
  pushRisk?: number;
  /** The push aims at a cell in a bend, which adds to its odds. */
  pushBend?: true;
  // Set only for squeeze targets ("push past" on screen): number of cars passed. Each adds
  // SQUEEZE_TIRE_PER_CAR to the tire cost.
  squeezePassed?: number;
  // Set only when the route changes lane 2 or more times (go around a blocker and rejoin, or a zig-zag).
  laneChanges?: number;
  // Set only when the car ended its last move tucked in behind a car: its tire and fuel cost carry the draft discount.
  drafted?: true;
  // Set only on a slingshot: a lane change that costs less because the car has been tucked in long enough. Playing it
  // uses the slingshot up (#345).
  slingshot?: true;
  // Set only on a slingshot that also carries the car a cell further than straight on (not on worn or empty resources).
  slingshotCell?: true;
  // Set only on a slingshot that would be out of reach at the full price: the draft is what opens this move.
  slingshotOnly?: true;
}

export interface MovementOptions {
  // The car's number, which is its pit box.
  box?: number;
  // The car ended its last move tucked in behind a car (not where it stands now: the leader has moved on by then).
  drafted?: boolean;
  // ... and has done so for DRAFT_SLINGSHOT_TURNS moves in a row: a lane change is a slingshot.
  slingshotReady?: boolean;
  // The slingshot also gives a cell: worn or empty tires and an empty tank do not lower the car's cap.
  slingshotCell?: boolean;
}

interface MovementCostRates {
  tireRate: number;
  fuelRate: number;
}

export interface MovementCostContext extends MovementCostRates {
  setup: CarSetup;
  /** The race has the corner option on (#267). */
  corners?: boolean;
}

// Setup multipliers on per-cell wear (1 = no penalty). Exported so bots can project wear. The tire pressures are not
// here: they change nothing (32 was always the best, so the choice had no trade-off, #163).
export function setupFactors(setup: CarSetup): {
  aeroTire: number;
  aeroFuel: number;
} {
  const { tire: aeroTire, fuel: aeroFuel } = WING_EFFECTS[setup.wing];
  return { aeroTire, aeroFuel };
}

/** The tire a move wears for running `overshoot` lap positions past a corner (#267), not rounded. */
export function cornerWear(overshoot: number, costs: MovementCostContext): number {
  return overshoot * CORNER_WEAR_CELLS * costs.tireRate * setupFactors(costs.setup).aeroTire;
}

// The wear of `distance` cells walked in a move that spends `movePoints` (#148); the move size scales it (a 9 burns
// more per cell than an 8, a 7 less) and the cost is kept to 0.1. Fuel counts the cells, tire their bend factors
// (`tireUnits`, their sum: #297, bend_wear.ts). A move that ran through a corner by `overshoot` lap positions wears
// extra tire (#267), by the tire rate and the wing only.
function computeCosts(
  distance: number,
  tireUnits: number,
  movePoints: number,
  costs: MovementCostContext,
  drafting = false,
  overshoot = 0
): Pick<TargetInfo, 'tireCost' | 'fuelCost' | 'bendTire' | 'cornerTire'> {
  const { aeroTire, aeroFuel } = setupFactors(costs.setup);
  const draftTire = drafting ? DRAFT_TIRE_FACTOR : 1;
  const draftFuel = drafting ? DRAFT_FUEL_FACTOR : 1;
  const size = moveFactor(movePoints);
  const tirePerUnit = costs.tireRate * size.tire * aeroTire * draftTire;

  const corner = cornerWear(overshoot, costs);
  const tireCost = roundWear(tireUnits * tirePerUnit + corner);
  const cornerTire = roundWear(corner);
  const fuelCost = roundWear(distance * costs.fuelRate * size.fuel * aeroFuel * draftFuel);
  const bendTire = roundWear((tireUnits - distance) * tirePerUnit);

  return {
    tireCost,
    fuelCost,
    ...(bendTire > 0 ? { bendTire } : {}),
    ...(cornerTire > 0 ? { cornerTire } : {})
  };
}

// The cheapest route to a cell: `steps` cells walked (what fuel is charged on), `tireUnits` their bend factors added up
// (what tire is charged on), `price` the move points.
interface Route {
  steps: number;
  tireUnits: number;
  price: number;
  laneChanges: number;
}

// The track as linked nodes, built once per track: the route search runs for every bot decision and every lookahead, so
// all that depends on the track alone (which steps are legal, which change lane) is worked out here, not in the search.
interface RouteNode {
  id: string;
  index: number;
  pitLane: boolean;
  bendFactor: number;
  edges: RouteEdge[];
}
interface RouteEdge {
  to: RouteNode;
  changesLane: boolean;
  diagonal: boolean;
}
interface RouteGraph {
  nodes: RouteNode[];
  byId: Map<string, RouteNode>;
}
const routeGraphs = new WeakMap<TrackIndex, RouteGraph>();
function routeGraphOf(trackIndex: TrackIndex): RouteGraph {
  let graph = routeGraphs.get(trackIndex);
  if (graph) return graph;
  const { cellMap, track } = trackIndex;
  const nodes = track.cells.map((c, index): RouteNode => ({
    id: c.id,
    index,
    pitLane: c.laneIndex === PIT_LANE,
    bendFactor: trackIndex.bendFactor.get(c.id) ?? 1,
    edges: []
  }));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (const node of nodes) {
    const from = must(cellMap.get(node.id), 'cell of a route node');
    for (const id of from.next) {
      const to = byId.get(id);
      const cell = cellMap.get(id);
      if (!to || !cell) continue;
      const toPitLane = cell.laneIndex === PIT_LANE;
      const toPitEntry = (cell.tags ?? []).includes('PIT_ENTRY');
      // pit entry only from lane 1, the rest of the pit lane only from the pit lane
      if (toPitEntry && from.laneIndex !== INNER_MAIN_LANE) continue;
      if (toPitLane && !toPitEntry && from.laneIndex !== PIT_LANE) continue;
      const changesLane =
        !toPitLane && from.laneIndex !== PIT_LANE && cell.laneIndex !== from.laneIndex;
      const diagonal = changesLane && lapAhead(trackIndex, from, cell) >= DIAGONAL_MIN_GAIN;
      node.edges.push({ to, changesLane, diagonal });
    }
  }
  graph = { nodes, byId };
  routeGraphs.set(trackIndex, graph);
  return graph;
}

const MAX_DIAGONALS = 12; // state slots per cell: more diagonal changes than that never fit the 9-point cap
const TIRE_EPSILON = 1e-9; // the same bends added up in another order are no saving

// Breadth-first over (cell, diagonal lane changes): the fewest steps per state, then the cheapest state per cell. Of two
// routes at the same price the one that wears the tires less wins (#297), then the one with fewer cells.
// Same traversal rules as the plain search (occupied cells block, pit entry only from lane 1, pit lane only from the
// pit lane). Results come in order of first discovery. Price: every lane change costs +1 move point on top of the cells walked. A sideways change (less
// than DIAGONAL_MIN_GAIN of lap position) is paid by the extra cell it walks; each diagonal one adds +1 (one change +1,
// out and back +2). A route from the track that enters the pit lane ends there (#329), unless `throughPit`: only the
// drawing of a move of several turns asks for that (move_path.ts).
function searchRoutes(
  trackIndex: TrackIndex,
  startCell: TrackCell,
  occupied: Set<string>,
  maxSteps: number,
  // Opt-in (the hot path skips it): the state each state came from, and the state of each cell's cheapest route.
  trace?: { parent: Int32Array; best: Int32Array },
  throughPit = false
): Map<string, Route & { minSteps: number }> {
  const g = routeGraphOf(trackIndex);
  const start = must(g.byId.get(startCell.id), 'start cell in the route graph');
  const pitEndsRoute = !throughPit && !start.pitLane;
  const blocked = new Uint8Array(g.nodes.length);
  for (const id of occupied) {
    const node = g.byId.get(id);
    if (node && node !== start) blocked[node.index] = 1;
  }
  const seen = new Uint8Array(g.nodes.length * MAX_DIAGONALS); // the step each state was reached at
  seen[start.index * MAX_DIAGONALS] = 255;
  const best = new Map<string, Route & { minSteps: number }>();
  let frontier = [{ node: start, diagonals: 0, laneChanges: 0, tireUnits: 0 }];
  for (let steps = 1; steps <= maxSteps && frontier.length > 0; steps += 1) {
    const nextFrontier: typeof frontier = [];
    for (const { node, diagonals, laneChanges, tireUnits: worn } of frontier) {
      if (pitEndsRoute && node.pitLane) continue;
      for (const { to, changesLane, diagonal } of node.edges) {
        if (blocked[to.index]) continue;
        const nextDiagonals = diagonal ? diagonals + 1 : diagonals;
        // Even the cheapest price of this route (cells + surcharges beyond the first) is over budget: prune.
        if (nextDiagonals > 1 && steps + nextDiagonals - 1 > maxSteps) continue;
        const key = to.index * MAX_DIAGONALS + nextDiagonals;
        // Reached before: only another way of as many cells, easier on the tires, replaces it.
        if (seen[key] && seen[key] !== steps) continue;
        const tireUnits = worn + to.bendFactor;
        const nextChanges = changesLane ? laneChanges + 1 : laneChanges;
        const state = { node: to, diagonals: nextDiagonals, laneChanges: nextChanges, tireUnits };
        if (seen[key]) {
          const at = nextFrontier.findIndex((s) => s.node === to && s.diagonals === nextDiagonals);
          const known = must(nextFrontier[at], 'state reached in this step');
          if (tireUnits >= known.tireUnits - TIRE_EPSILON) continue;
          nextFrontier[at] = state;
        } else {
          seen[key] = steps;
          nextFrontier.push(state);
        }
        if (trace) trace.parent[key] = node.index * MAX_DIAGONALS + diagonals;
        const price = steps + nextDiagonals;
        const known = best.get(to.id);
        // frontiers go by steps, so the first visit has the fewest; later visits can win on price, then on tire.
        if (known && price > known.price) continue;
        if (known?.price === price && tireUnits >= known.tireUnits - TIRE_EPSILON) continue;
        if (trace) trace.best[to.index] = key;
        best.set(to.id, {
          steps,
          tireUnits,
          price,
          laneChanges: nextChanges,
          minSteps: known ? known.minSteps : steps
        });
      }
    }
    frontier = nextFrontier;
  }
  return best;
}

/**
 * The cells of the route the engine prices for a main-lane target (start and target included): the cheapest by move
 * points, the least tire wear among those, as `computeValidTargets` charges it. Null when the search does not reach the
 * target within `maxSteps` (pit lane, squeeze), so the caller draws something else.
 */
export function routeCells(
  trackIndex: TrackIndex,
  startCellId: string,
  targetCellId: string,
  occupied: Set<string>,
  maxSteps: number,
  throughPit = false
): string[] | null {
  const { cellMap } = trackIndex;
  const startCell = cellMap.get(startCellId);
  const g = routeGraphOf(trackIndex);
  const target = g.byId.get(targetCellId);
  const start = g.byId.get(startCellId);
  if (!startCell || !target || !start || target === start) return null;
  const trace = {
    parent: new Int32Array(g.nodes.length * MAX_DIAGONALS),
    best: new Int32Array(g.nodes.length).fill(-1)
  };
  searchRoutes(trackIndex, startCell, occupied, maxSteps, trace, throughPit);
  let key = must(trace.best[target.index], 'best state');
  if (key < 0) return null;
  const cells: string[] = [];
  for (;;) {
    const node = must(g.nodes[Math.floor(key / MAX_DIAGONALS)], 'route node');
    cells.push(node.id);
    if (node === start) return cells.reverse();
    key = must(trace.parent[key], 'parent state');
  }
}

export function computeValidTargets(
  trackIndex: TrackIndex,
  startCellId: string,
  occupied: Set<string>,
  maxSteps: number,
  options: MovementOptions = {},
  costs: MovementCostContext
): Map<string, TargetInfo> {
  const { cellMap } = trackIndex;
  const startCell = cellMap.get(startCellId);
  if (!startCell) return new Map();
  if (startCell.laneIndex === PIT_LANE) {
    return computePitLaneTargets(trackIndex, startCell, occupied, maxSteps, options, costs);
  }

  // Drafting: the car ended its last move tucked in behind a car (see draftSystem).
  const drafted = options.drafted === true;
  const slingshotReady = drafted && options.slingshotReady === true;
  const slingshotCell = slingshotReady && options.slingshotCell === true;

  // A slingshot is priced under its route, which may cost more than the car has: search that much further.
  const reach = slingshotCell ? maxSteps + SLINGSHOT_POINTS : maxSteps;
  const routes = searchRoutes(trackIndex, startCell, occupied, reach);
  // Fewest steps per cell, in discovery order.
  const dist = new Map<string, number>([[startCellId, 0]]);
  for (const [id, route] of routes) dist.set(id, route.minSteps);

  const targets = new Map<string, TargetInfo>();
  for (const [cellId, d] of dist.entries()) {
    if (d <= 0) continue;
    if (occupied.has(cellId)) continue;
    const cell = cellMap.get(cellId);
    if (!cell) continue;
    if (cell.laneIndex !== PIT_LANE && Math.abs(cell.laneIndex - startCell.laneIndex) > 1) {
      continue;
    }
    const isPitEntryTarget = (cell.tags ?? []).includes('PIT_ENTRY');
    // Main-lane moves are priced by their cheapest route (lane changes included); the pit lane keeps the plain walk.
    const route: Route | undefined = cell.laneIndex !== PIT_LANE ? routes.get(cellId) : undefined;
    // A lane change must advance: no sideways target, by lap position or by zone (the owner's rule, #108).
    if (
      cell.laneIndex !== startCell.laneIndex &&
      !isPitEntryTarget &&
      (cell.zoneIndex === startCell.zoneIndex ||
        lapAhead(trackIndex, startCell, cell) < DIAGONAL_MIN_GAIN)
    ) {
      continue;
    }
    if (cell.laneIndex === PIT_LANE) {
      if (!isPitEntryTarget) continue;
      if (d !== 1) continue;
    }
    const steps = route?.steps ?? d;
    const fullPrice = route?.price ?? computeMoveSpend(d, startCell.laneIndex, cell.laneIndex);
    // Slingshot (#345): a move into the next lane skips the point of its lane change, a surcharge or a step to the side,
    // and gets a cell on top. A move that gets no cell (out and back, or a car slowed by its tires or tank) only skips a
    // surcharge.
    const extraCell =
      slingshotCell && route !== undefined && cell.laneIndex !== startCell.laneIndex;
    const slingshot =
      extraCell || (slingshotReady && route !== undefined && route.price > route.steps);
    const discount = extraCell ? SLINGSHOT_POINTS : slingshot ? 1 : 0;
    const moveSpend = Math.max(1, fullPrice - discount);
    if (moveSpend > maxSteps) continue;

    const info: TargetInfo = {
      distance: steps,
      moveSpend,
      ...computeCosts(
        steps,
        route?.tireUnits ?? steps,
        moveSpend,
        costs,
        drafted,
        costs.corners ? cornerOvershoot(trackIndex, startCell, cell) : 0
      ),
      isPitTrigger: false
    };
    if (route && route.laneChanges >= 2) info.laneChanges = route.laneChanges;
    if (drafted) info.drafted = true;
    if (slingshot) {
      info.slingshot = true;
      if (extraCell) info.slingshotCell = true;
      if (fullPrice > maxSteps) info.slingshotOnly = true;
    }
    targets.set(cellId, info);
  }

  return targets;
}

/**
 * The pit lane (#332): up to `PIT_SPEED` cells along the driving lane, never through a car. A car coming in may
 * go into its own box (`options.box`), from the cell before it, and no further than that cell: coming in means a stop.
 * After the service it pulls out onto the cell in front of the next box, past the way in, and drives to the exit. At pit
 * speed a car wears nothing and spends no move points, so no box is dearer than another.
 *
 * A move that reaches the exit, or starts on it, carries on along lane 1 while the cells are free: up to 3 of them, at
 * `PIT_JOIN_PRICES` and with their wear. They come on top of the pit speed limit, whatever was driven before the exit,
 * so every box still costs the same turns.
 */
function computePitLaneTargets(
  trackIndex: TrackIndex,
  startCell: TrackCell,
  occupied: Set<string>,
  maxSteps: number,
  options: MovementOptions,
  costs: MovementCostContext
): Map<string, TargetInfo> {
  const { cellMap } = trackIndex;
  const box = trackIndex.pitBoxes.get(options.box ?? 0);
  const targets = new Map<string, TargetInfo>();
  const add = (id: string, distance: number, isPitTrigger: boolean) =>
    targets.set(id, { distance, moveSpend: 0, tireCost: 0, fuelCost: 0, isPitTrigger });
  let current = startCell;
  let driven = 0;
  while (driven < PIT_SPEED) {
    if (box && current.next.includes(box.id)) {
      if (!occupied.has(box.id)) add(box.id, driven + 1, true);
      return targets;
    }
    const ahead = current.next
      .map((id) => cellMap.get(id))
      .find((c) => c?.laneIndex === PIT_LANE && c.box === undefined);
    if (!ahead) break;
    if (occupied.has(ahead.id)) return targets;
    driven += 1;
    add(ahead.id, driven, false);
    current = ahead;
  }
  if (!(current.tags ?? []).includes('PIT_EXIT')) return targets;
  let tireUnits = 0;
  for (const [i, moveSpend] of PIT_JOIN_PRICES.entries()) {
    const ahead = current.next
      .map((id) => cellMap.get(id))
      .find((c) => c?.laneIndex === INNER_MAIN_LANE);
    if (!ahead || occupied.has(ahead.id) || moveSpend > maxSteps) break;
    tireUnits += trackIndex.bendFactor.get(ahead.id) ?? 1;
    targets.set(ahead.id, {
      distance: driven + i + 1,
      moveSpend,
      ...computeCosts(i + 1, tireUnits, moveSpend, costs),
      isPitTrigger: false
    });
    current = ahead;
  }
  return targets;
}

/**
 * Pushing past the car ahead in the own lane (#331): the free cells beyond it, straight on through the cars. A cell costs
 * the points it always does, and every car passed SQUEEZE_TIRE_PER_CAR tire. From the pit exit cell the lane is lane 1,
 * as far and at the price of joining the track (`PIT_JOIN_PRICES`). The caller keeps the normal move where both reach a cell.
 */
export function computeSqueezeTargets(
  trackIndex: TrackIndex,
  startCellId: string,
  occupied: Set<string>,
  maxSteps: number,
  costs: MovementCostContext,
  drafted = false
): Map<string, TargetInfo> {
  const { cellMap } = trackIndex;
  const startCell = cellMap.get(startCellId);
  const targets = new Map<string, TargetInfo>();
  if (!startCell) return targets;
  const inPit = startCell.laneIndex === PIT_LANE;
  if (inPit && !(startCell.tags ?? []).includes('PIT_EXIT')) return targets;
  const lane = inPit ? INNER_MAIN_LANE : startCell.laneIndex;

  let current = startCell;
  let passed = 0;
  let tireUnits = 0;
  for (let steps = 1; ; steps += 1) {
    const moveSpend = inPit ? PIT_JOIN_PRICES[steps - 1] : steps;
    if (moveSpend === undefined || moveSpend > maxSteps) return targets;
    const ahead = current.next.map((id) => cellMap.get(id)).find((c) => c?.laneIndex === lane);
    if (!ahead) return targets;
    current = ahead;
    tireUnits += trackIndex.bendFactor.get(ahead.id) ?? 1;
    if (occupied.has(ahead.id)) {
      passed += 1;
      continue;
    }
    if (passed === 0) continue;
    // from the pit exit nothing pays for a corner: `startCell` is in the pit lane
    const overshoot = costs.corners ? cornerOvershoot(trackIndex, startCell, ahead) : 0;
    const wear = computeCosts(steps, tireUnits, moveSpend, costs, drafted, overshoot);
    targets.set(ahead.id, {
      distance: steps,
      moveSpend,
      ...wear,
      // the tow makes the drive cheaper, not the contact
      tireCost: roundWear(wear.tireCost + SQUEEZE_TIRE_PER_CAR * passed),
      isPitTrigger: false,
      squeezePassed: passed,
      ...(drafted ? { drafted } : {})
    });
  }
}
