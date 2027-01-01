import {
  DRAFT_RANGE,
  LOCKUP_SHORT,
  LOCKUP_TIRE,
  NORMAL_MOVE_POINTS,
  OUTER_MAIN_LANE,
  PIT_LANE,
  SQUEEZE_TIRE_PER_CAR
} from '../constants';
import { must } from '../must';
import type { ResourceRules } from '../rules/resource_rules';
import type { BotLevel, Car } from '../types/car';
import type { TrackCell } from '../types/track';
import {
  cellsToFeeder,
  cellsToFlag,
  cornerApproachCost,
  forwardGain,
  isFinalLap,
  resourceWeights,
  stopIsDue,
  sustainablePace,
  tireStretch,
  turnsLeft,
  wearPerCell,
  type BotPlanContext
} from './bot_plan';
import {
  EASY_IGNORE_STYLE,
  EASY_NOISE,
  HARD_ADAPT,
  LANE_SPAN,
  PACE_WEIGHT,
  PUSH_COVER,
  PUSH_RELUCTANCE,
  PERSONALITIES
} from './bot_style';
import type { TargetInfo } from './movement_system';
import { computeMoveSpend, getRemainingBudget } from './move_budget_system';
import { shouldOpenPitModal } from './pit_system';
import { moveFactor } from './resource_system';
import { trackFwd } from './track_index';

export type { BotLevel };

type BotAction =
  | { type: 'skip' }
  | { type: 'pit'; target: TrackCell; info: TargetInfo }
  | { type: 'move'; target: TrackCell; info: TargetInfo; moveSpend: number };

interface BotHeuristicOptions {
  lowResourceThreshold?: number;
  pitBonus?: number;
  pitPenalty?: number;
}

interface BotCandidateScore {
  cellId: string;
  info: TargetInfo;
  score: number;
}

export interface BotDecisionTrace {
  lowResources: boolean;
  heuristics: Required<BotHeuristicOptions>;
  candidates: BotCandidateScore[];
  selectedCellId: string | null;
}

interface BotDecisionResult {
  action: BotAction;
  trace: BotDecisionTrace;
}

const DEFAULTS: Required<BotHeuristicOptions> = {
  lowResourceThreshold: 25,
  pitBonus: 5,
  pitPenalty: 2
};

export function evaluateBotTargets(
  targets: Map<string, TargetInfo>,
  car: Car,
  options: BotHeuristicOptions = {}
): BotDecisionTrace {
  const { lowResourceThreshold, pitBonus, pitPenalty } = { ...DEFAULTS, ...options };
  const lowResources = car.tire <= lowResourceThreshold || car.fuel <= lowResourceThreshold;

  if (targets.size === 0) {
    return {
      lowResources,
      heuristics: { lowResourceThreshold, pitBonus, pitPenalty },
      candidates: [],
      selectedCellId: null
    };
  }

  let selectedCellId: string | null = null;
  let bestScore = -Infinity;

  const entries = Array.from(targets.entries()).sort(([a], [b]) => a.localeCompare(b));
  const candidates: BotCandidateScore[] = [];
  for (const [cellId, info] of entries) {
    let score = info.distance * 10 - (info.tireCost + info.fuelCost);
    if (info.isPitTrigger) {
      score += lowResources ? pitBonus : -pitPenalty;
    }
    candidates.push({ cellId, info, score });
    if (score > bestScore) {
      bestScore = score;
      selectedCellId = cellId;
    }
  }

  return {
    lowResources,
    heuristics: { lowResourceThreshold, pitBonus, pitPenalty },
    candidates,
    selectedCellId
  };
}

// "autopilot" is what the server plays for an AFK player: deliberately mediocre, so engaged
// players always do better. It never pits and never takes more than a median-distance move.
export type BotPolicy = 'autopilot' | BotLevel;

export function evaluateAutopilotTargets(
  targets: Map<string, TargetInfo>,
  car: Car,
  cellMap: Map<string, TrackCell>
): BotDecisionTrace {
  const heuristics = { ...DEFAULTS };
  // It never pushes (#271): a lock-up would be the absent player's.
  const entries = Array.from(targets.entries())
    .filter(([, info]) => !info.push)
    .sort(([a], [b]) => a.localeCompare(b));
  // ponytail: if only pit boxes are reachable we still pick one (a skip would be rejected as
  // moves_available and stall the race); the autopilot only avoids pitting when it has a choice.
  const nonPit = entries.filter(([, info]) => !info.isPitTrigger);
  // Nor does it push past a car while it has another move: the tire is the absent player's (#331).
  const noPush = nonPit.filter(([, info]) => !info.squeezePassed);
  const onTrack = noPush.some(([id]) => cellMap.get(id)?.laneIndex !== PIT_LANE);
  const pool = onTrack ? noPush : nonPit.length > 0 ? nonPit : entries;
  const distances = pool.map(([, info]) => info.distance).sort((a, b) => a - b);
  const median = distances[Math.floor((distances.length - 1) / 2)] ?? 0;
  const fromLane = cellMap.get(car.cellId)?.laneIndex;
  const inPool = new Set(pool.map(([cellId]) => cellId));

  let selectedCellId: string | null = null;
  let bestScore = -Infinity;
  const candidates: BotCandidateScore[] = [];
  for (const [cellId, info] of entries) {
    // Closest to the median first, then the current lane, then the shorter move.
    const score = inPool.has(cellId)
      ? -Math.abs(info.distance - median) * 1000 +
        (cellMap.get(cellId)?.laneIndex === fromLane ? 100 : 0) -
        info.distance
      : -1e9;
    candidates.push({ cellId, info, score });
    if (score > bestScore) {
      bestScore = score;
      selectedCellId = cellId;
    }
  }
  return {
    lowResources:
      car.tire <= DEFAULTS.lowResourceThreshold || car.fuel <= DEFAULTS.lowResourceThreshold,
    heuristics,
    candidates,
    selectedCellId
  };
}

// The score a move loses for running faster than the car can keep to the flag. A push by a car with nothing to save
// (#271) is only charged PUSH_RELUCTANCE a point: it takes its points from later moves, not from the tank.
function paceCost(spend: number, push: number | undefined, pace: number, covered: boolean): number {
  if (covered && push !== undefined && spend - push <= pace) return push * PUSH_RELUCTANCE;
  return Math.max(0, spend - pace) * PACE_WEIGHT;
}

// Whether the tire and fuel left after a push and its expected lock-up still drive (most of the way, PUSH_COVER) to the flag at the car's pace, or, for
// a car that stops (`stops`) and gains by it, to its next stop.
function pushCovered(
  car: Car,
  from: TrackCell | undefined,
  info: TargetInfo,
  plan: BotPlanContext | undefined,
  stops: boolean,
  pace: number
): boolean {
  if (info.push === undefined || !plan || !from) return true;
  let cells =
    (plan.raceLaps - (car.lapCount ?? 0)) * plan.spineLen - trackFwd(from, plan.lane1FwdByZone);
  if (stops) {
    const { now, later, never } = turnsLeft(car, from, plan);
    const entry = cellsToFeeder(from, plan);
    if (entry !== null && Math.min(now, later) < never) {
      cells = Math.min(cells, now <= later ? entry : entry + plan.spineLen);
    }
  }
  const rest = Math.max(0, cells - info.distance) * PUSH_COVER;
  const wear = wearPerCell(car.setup, plan.resources);
  const size = moveFactor(Math.min(pace, plan.resources.moveCap(car)));
  const lockupTire = ((info.pushRisk ?? 0) / 100) * LOCKUP_TIRE;
  return (
    car.tire - info.tireCost - lockupTire >= rest * wear.tire * size.tire &&
    car.fuel - info.fuelCost >= rest * wear.fuel * size.fuel
  );
}

// What a push is expected to cost in score (#271): the odds times the cells it stops short, ten points each, and the
// flat spot. Bots read the odds, never the dice.
function lockupCost(info: TargetInfo, tireWeight: number): number {
  return ((info.pushRisk ?? 0) / 100) * (LOCKUP_SHORT * 10 + LOCKUP_TIRE * tireWeight);
}

// ---- Easy: the plain score with seeded noise ----------------------------------------------------

const EASY_LOW_RESOURCE_THRESHOLD = 10;
// Chance of taking the best, second and third best move.
const EASY_PICK_WEIGHTS = [0.5, 0.3, 0.2] as const;

// FNV-1a over the state that changes every turn, then mulberry32: deterministic, no Math.random.
function seededUnit(car: Car, seed = 0, salt = 0): number {
  const key = [
    seed,
    salt,
    car.carId,
    car.cellId,
    car.lapCount ?? 0,
    car.moveCycle.index,
    car.moveCycle.spent.join(','),
    car.tire,
    car.fuel
  ].join('|');
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i += 1) {
    h = Math.imul(h ^ key.charCodeAt(i), 0x01000193);
  }
  let t = (h + 0x6d2b79f5) | 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function evaluateEasyTargets(
  targets: Map<string, TargetInfo>,
  car: Car,
  cellMap?: Map<string, TrackCell>,
  plan?: BotPlanContext
): BotDecisionTrace {
  const trace = evaluateBotTargets(targets, car, {
    lowResourceThreshold: EASY_LOW_RESOURCE_THRESHOLD
  });
  if (trace.candidates.length === 0) return trace;
  const seed = plan?.seed ?? 0;
  // Sloppy driver: follows its style only most of the time, and every score gets noise.
  const from = cellMap?.get(car.cellId);
  const follows = !!plan?.style && !!from && seededUnit(car, seed, -1) >= EASY_IGNORE_STYLE;
  const sloppy = plan ? EASY_NOISE : 0;
  // It plans no stop, but it does save fuel and tires on the way to the flag (#297).
  const pace =
    plan && from && from.laneIndex !== PIT_LANE ? sustainablePace(car, from, plan) : Infinity;
  // A push it cannot afford to the flag (it plans no stop) is not ranked at all: its pick is among the best three, so a
  // penalty alone would not keep it out.
  trace.candidates = trace.candidates.filter((c) =>
    pushCovered(car, from, c.info, plan, false, pace)
  );
  if (trace.candidates.length === 0) return { ...trace, selectedCellId: null };
  trace.candidates.forEach((c, i) => {
    c.score -=
      paceCost(c.info.moveSpend ?? c.info.distance, c.info.push, pace, true) +
      lockupCost(c.info, 1);
    // `follows` is only true when `plan`, `cellMap` and `from` exist
    if (follows && plan && cellMap) {
      const cell = cellMap.get(c.cellId);
      c.score += fieldScore(
        from,
        cell,
        forwardGain(from, cell, c.info.distance, plan),
        plan,
        false
      );
    }
    if (sloppy) c.score += (seededUnit(car, seed, i) - 0.5) * 2 * sloppy;
  });
  const ranked = [...trace.candidates].sort(
    (a, b) => b.score - a.score || a.cellId.localeCompare(b.cellId)
  );
  const top = ranked.slice(0, EASY_PICK_WEIGHTS.length);
  const weights = EASY_PICK_WEIGHTS.slice(0, top.length);
  let roll = seededUnit(car, seed, -2) * weights.reduce((sum, w) => sum + w, 0);
  let pick = must(top[0], 'best ranked candidate');
  for (const [i, candidate] of top.entries()) {
    roll -= must(weights[i], 'pick weight');
    if (roll < 0) {
      pick = candidate;
      break;
    }
  }
  return { ...trace, selectedCellId: pick.cellId };
}

// What the field around the car is worth to its style: the personality's weights, plus Hard's.
// `gain` is the move's `forwardGain`; `adapt` is false for Easy.
function fieldScore(
  from: TrackCell | undefined,
  cell: TrackCell | undefined,
  gain: number,
  plan: BotPlanContext,
  adapt = plan.adapt
): number {
  if (!from || !cell || cell.laneIndex === PIT_LANE || from.laneIndex === PIT_LANE) return 0;
  const style = plan.style ?? PERSONALITIES.balanced;
  const extra = adapt ? HARD_ADAPT : { overtake: 0, tow: 0, innerLane: 0 };
  const len = plan.spineLen;
  let score = 0;
  score +=
    ((style.innerLane + extra.innerLane) * LANE_SPAN * (OUTER_MAIN_LANE - cell.laneIndex)) /
    (OUTER_MAIN_LANE - 1);
  if (cell.laneIndex !== from.laneIndex) score += style.laneChange;
  const overtake = style.overtake + extra.overtake;
  let inTow = false;
  for (const r of plan.rivals ?? []) {
    const ahead = (r.fwd - from.forwardIndex + len) % len;
    if (ahead > 0 && ahead < gain) score += overtake;
    if (r.lane !== cell.laneIndex) continue;
    const gapAhead = (r.fwd - cell.forwardIndex + len) % len;
    if (gapAhead > 0 && gapAhead <= DRAFT_RANGE) inTow = true;
  }
  if (inTow) score += style.tow + extra.tow;
  return score;
}

// ---- Normal: the plain score plus the move-budget cycle and the pit plan ----------------------

const NORMAL = {
  // per cell of budget that can no longer be spent in the rest of the cycle
  wasteWeight: 10,
  pitBoxBonus: 100,
  pitEntryBonus: 150,
  pitEntryAvoid: 40,
  finalLapPitAvoid: 1000,
  landOnFeederBonus: 80,
  overshootFeederPenalty: 120,
  // per cell the car stops too close behind a queue at the entry, and two more for being in that place at all
  queuePenalty: 10,
  innerLaneBonus: 20
} as const;

// `plan` carries the race context; without it the pit and final-lap parts are skipped.
export function evaluateNormalTargets(
  targets: Map<string, TargetInfo>,
  car: Car,
  cellMap: Map<string, TrackCell>,
  resources: ResourceRules,
  plan?: BotPlanContext
): BotDecisionTrace {
  const heuristics = { ...DEFAULTS };
  // The most one move may spend on a healthy car, not the empty-tire crawl cap.
  const fullCap = resources.moveCap({ tire: 100, fuel: 100, setup: car.setup });
  const lowResources =
    car.tire <= heuristics.lowResourceThreshold || car.fuel <= heuristics.lowResourceThreshold;
  const from = cellMap.get(car.cellId);
  const inPitLane = from?.laneIndex === PIT_LANE;
  const budget = getRemainingBudget(car.moveCycle, resources.cycleBudget(car));
  const movesLeft = car.moveCycle.spent.length - car.moveCycle.index;
  const finalLap = plan ? isFinalLap(car, plan) : false;
  const stopDue = plan && from && !inPitLane ? stopIsDue(car, from, plan) : false;
  const toFeeder = plan && from && !inPitLane ? cellsToFeeder(from, plan) : null;
  const weights =
    plan && from && !inPitLane ? resourceWeights(car, from, plan) : { tire: 1, fuel: 1 };
  // The pass before the last one: taken when the car happens to land on the feeder, so that a field on the same tires
  // does not queue at the entry in one lap (#297).
  const stopFits =
    plan && from && !inPitLane && !stopDue ? stopIsDue(car, from, plan, true) : false;
  // A due stop replaces the tires and fills the tank: saving them then only holds the car outside, past the pit entry
  // (#289).
  if (stopDue) weights.tire = weights.fuel = 1;
  let overshootPenalty: number = NORMAL.overshootFeederPenalty;
  if (stopDue && plan && from) {
    // A miss also costs what the next best plan is slower, ten points a cell.
    const { now, later, never } = turnsLeft(car, from, plan);
    overshootPenalty += Math.max(0, Math.min(later, never) - now) * NORMAL_MOVE_POINTS * 10;
  }
  const wear = wearPerCell(car.setup, resources);
  const style = plan?.style ?? PERSONALITIES.balanced;
  // The largest move size the car can keep to the flag: each point above it costs PACE_WEIGHT.
  const pace = plan && from && !inPitLane ? sustainablePace(car, from, plan) : fullCap;

  let selectedCellId: string | null = null;
  let bestScore = -Infinity;
  const candidates: BotCandidateScore[] = [];
  const entries = Array.from(targets.entries()).sort(([a], [b]) => a.localeCompare(b));
  for (const [cellId, info] of entries) {
    const cell = cellMap.get(cellId);
    // Progress along the track (forwardIndex), not cells walked.
    const gain = forwardGain(from, cell, info.distance, plan);
    let score = gain * 10 - (info.tireCost + info.fuelCost);
    // A resource that will run out before the flag is worth more than a point per unit, but only
    // the part of a move's cost above what the same stretch of the lap costs on average is a real saving or waste
    // (lane, move size, tow); the average itself, bends included, is paid for any progress.
    const hit = SQUEEZE_TIRE_PER_CAR * (info.squeezePassed ?? 0);
    const tireCells = plan && from && cell ? tireStretch(from, cell, plan) : gain;
    score -=
      (weights.tire - 1) * (info.tireCost - hit - tireCells * wear.tire) +
      (weights.fuel - 1) * (info.fuelCost - gain * wear.fuel);
    // The tire a squeeze costs is worth the cells it loses the car later, on tires that are worn sooner (#283) or to its
    // stop, ten points each, plus a cell per car: without that margin a fifth more cars ran dry (#331).
    if (hit > 0 && plan && from && !inPitLane) {
      const pushed = { ...car, tire: Math.max(0, car.tire - hit) };
      const extra = cellsToFlag(pushed, from, plan) - cellsToFlag(car, from, plan);
      score -= (extra + (info.squeezePassed ?? 0)) * 10;
    }

    // Not at any price, though: a move that empties one loses cells on the next, unless it ends at the entry.
    const after = { tire: car.tire - info.tireCost, fuel: car.fuel - info.fuelCost };
    if (stopDue && Math.min(after.tire, after.fuel) <= 0 && gain !== toFeeder) {
      score -= (fullCap - resources.moveCap({ tire: 0, fuel: 0, setup: car.setup })) * 10;
    }

    // Arrive at the next corner right (#267).
    if (plan?.corners && cell && !inPitLane && cell.laneIndex !== PIT_LANE) {
      score -= cornerApproachCost(cell, pace, car.setup, weights.tire, plan);
    }

    score -= lockupCost(info, weights.tire);

    // Budget cycle: unspendable leftovers are lost, and a spend above the even share starves the
    // remaining moves (no room for a lane change or a gap).
    // (pit-lane moves are priced into the stop decision itself).
    if (cell?.laneIndex !== PIT_LANE) {
      const covered = pushCovered(car, from, info, plan, true, pace);
      score -= paceCost(info.moveSpend ?? info.distance, info.push, pace, covered);
    }
    if (movesLeft > 1 && cell?.laneIndex !== PIT_LANE) {
      const spend = info.moveSpend ?? info.distance;
      const left = budget - spend;
      const laterMoves = movesLeft - 1;
      score -= Math.max(0, left - fullCap * laterMoves) * NORMAL.wasteWeight;
      const evenShare = budget / movesLeft;
      const laterShare = left / laterMoves;
      if (laterShare < evenShare) score -= (evenShare - laterShare) * style.shareWeight;
    }

    if (info.isPitTrigger) {
      score += lowResources || inPitLane ? NORMAL.pitBoxBonus : -heuristics.pitPenalty;
    } else if (cell && plan) {
      const tags = cell.tags ?? [];
      if (cell.laneIndex === PIT_LANE && !inPitLane && tags.includes('PIT_ENTRY')) {
        if (finalLap) score -= NORMAL.finalLapPitAvoid;
        else score += stopDue || stopFits ? NORMAL.pitEntryBonus : -NORMAL.pitEntryAvoid;
      } else if ((stopDue || stopFits) && from && cell.laneIndex !== PIT_LANE) {
        // Steer for the one cell a stop can start from: lane 1, landing exactly on it.
        if (stopDue) score += NORMAL.innerLaneBonus * (OUTER_MAIN_LANE - cell.laneIndex);
        if (toFeeder !== null && toFeeder > 0) {
          const delta = (cell.forwardIndex - from.forwardIndex + plan.spineLen) % plan.spineLen;
          // Coming in takes at least a cell a lane: a car that ends closer than that has missed the feeder (#289).
          const wayIn = cell.laneIndex - 1;
          if (delta === toFeeder && cell.laneIndex === 1) score += NORMAL.landOnFeederBonus;
          else if (stopDue && delta + wayIn > toFeeder) score -= overshootPenalty;
          else if (stopDue) {
            // One car a turn goes in, and a car in the queue drives at least a cell a turn: with fewer cells left than
            // cars ahead (and two a lane still to cross) it is pushed past the entry (#297).
            const left = toFeeder - delta;
            const queue = (plan.rivals ?? []).filter((r) => {
              const ahead = (r.fwd - cell.forwardIndex + plan.spineLen) % plan.spineLen;
              return ahead > 0 && ahead <= left;
            }).length;
            const short = queue + 2 * wayIn - left;
            if (short > 0) score -= NORMAL.queuePenalty * (short + 2);
          }
        }
      }
    }

    if (plan) score += fieldScore(from, cell, gain, plan);

    candidates.push({ cellId, info, score });
    if (score > bestScore) {
      bestScore = score;
      selectedCellId = cellId;
    }
  }
  return { lowResources, heuristics, candidates, selectedCellId };
}

/**
 * In the pit lane every bot and the autopilot drives as far as it may (#332): there is one lane, and a car that dawdles
 * holds up the ones behind it. Its own box is always the furthest target, and a car that can join the track does: which
 * of those cells is weighed like any move. Elsewhere `targets` as they are.
 */
function pitLaneDrive(
  targets: Map<string, TargetInfo>,
  cellMap: Map<string, TrackCell>
): Map<string, TargetInfo> {
  const entries = [...targets].filter(([id]) => {
    const cell = cellMap.get(id);
    return cell?.laneIndex === PIT_LANE && !(cell.tags ?? []).includes('PIT_ENTRY');
  });
  if (entries.length === 0) return targets;
  const joins = [...targets].filter(
    ([id]) => (cellMap.get(id)?.laneIndex ?? PIT_LANE) !== PIT_LANE
  );
  if (joins.length > 0) return new Map(joins);
  return new Map([entries.reduce((a, b) => (b[1].distance > a[1].distance ? b : a))]);
}

export function decideBotActionWithTrace(
  allTargets: Map<string, TargetInfo>,
  car: Car,
  cellMap: Map<string, TrackCell>,
  resources: ResourceRules,
  policy: BotPolicy = 'normal',
  plan?: BotPlanContext
): BotDecisionResult {
  const targets = pitLaneDrive(allTargets, cellMap);
  // "hard" ranks its candidates with the Normal score; the lookahead lives in raceEngine.
  const trace =
    policy === 'autopilot'
      ? evaluateAutopilotTargets(targets, car, cellMap)
      : policy === 'easy'
        ? evaluateEasyTargets(targets, car, cellMap, plan)
        : evaluateNormalTargets(targets, car, cellMap, resources, plan);
  if (!trace.selectedCellId) return { action: { type: 'skip' }, trace };
  const selected = trace.candidates.find((candidate) => candidate.cellId === trace.selectedCellId);
  if (!selected) return { action: { type: 'skip' }, trace };

  const targetCell = cellMap.get(selected.cellId);
  if (!targetCell) return { action: { type: 'skip' }, trace };
  if (selected.info.isPitTrigger && shouldOpenPitModal(car, targetCell)) {
    return { action: { type: 'pit', target: targetCell, info: selected.info }, trace };
  }
  const fromCell = cellMap.get(car.cellId);
  if (!fromCell) return { action: { type: 'skip' }, trace };
  const moveSpend =
    selected.info.moveSpend ??
    computeMoveSpend(selected.info.distance, fromCell.laneIndex, targetCell.laneIndex);
  return { action: { type: 'move', target: targetCell, info: selected.info, moveSpend }, trace };
}

export function decideBotAction(
  targets: Map<string, TargetInfo>,
  car: Car,
  cellMap: Map<string, TrackCell>,
  resources: ResourceRules,
  policy: BotPolicy = 'normal',
  plan?: BotPlanContext
): BotAction {
  return decideBotActionWithTrace(targets, car, cellMap, resources, policy, plan).action;
}
