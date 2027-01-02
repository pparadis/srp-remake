// The race as one player's page sees it, without Phaser: the solo turn loop (the human's action, then the bots
// until a human is on turn), the online state from the server, who may control the active car, the HUD snapshot,
// the feel events and the sandbox edits. RaceScene owns one and only draws it; tests drive it directly.
import { DRAFT_SLINGSHOT_TURNS, HEAVY_FUEL, PIT_LANE, type Compound } from '../constants';
import { must } from '../must';
import type { BotLevel, Car } from '../types/car';
import type { TrackCell, TrackData } from '../types/track';
import { draftAhead } from '../systems/draft_system';
import { setupFactors, type TargetInfo } from '../systems/movement_system';
import {
  bestSetup,
  buildPlanContext,
  pitSetupFor,
  sustainablePace,
  wearPerCell,
  type BotPlanContext
} from '../systems/bot_plan';
import { isHeavy, loweredTireCap, resourcesOf, roundWear } from '../systems/resource_system';
import { rankPosition } from '../systems/track_index';
import { pitAdvice, stintEstimate, type PitStints } from '../systems/strategy';
import { createFeelMemory, detectFeel, type FeelEvent } from '../systems/feel_events';
import { computeMoveSpend, getRemainingBudget } from '../systems/move_budget_system';
import { carColor } from '../systems/spawn_system';
import { movePath } from '../systems/move_path';
import { hasFinishedRace, lapInProgress } from '../systems/lap_progress';
import { sortCarsByProgress } from '../systems/ordering_system';
import {
  carsMovedInOrder,
  feedLines,
  passedBy,
  type FeedKind,
  type FeedLine
} from '../systems/race_feed';
import {
  PERSONALITIES,
  personalityFor,
  personalityOf,
  type Personality,
  type PersonalityKey
} from '../systems/bot_style';
import { finishOrder } from '../systems/race_recap';
import {
  applyAction,
  canSkipTurn,
  computeTargets,
  createRace,
  createRaceContext,
  decideBotAction,
  type RaceAction,
  type RaceContext,
  type RaceSeat,
  type RaceState
} from './race_engine';
import {
  budgetLeftOf,
  editCar,
  placeCar,
  type CarEdit,
  restorePosition,
  setActiveCar
} from './sandbox';
import {
  appendBotDecisionEntry,
  buildBotDecisionSnapshot,
  serializeBotTargets,
  serializeBotTrace,
  type BotDecisionLogEntry
} from '../scenes/debug/bot_decision_debug';
import { buildGameDebugSnapshot } from '../scenes/debug/game_debug_snapshot';
import {
  resourceLevel,
  type HudCar,
  type HudHover,
  type HudMove,
  type HudSnapshot
} from '../../ui/hud';
import type { SandboxSnapshot } from '../../ui/sandbox_panel';
import type { AppliedTurnSummary, PublicLobby, TurnSource } from '../../net/backend_api';
import { toEngineRace } from '../../net/race_sync';
import type { RaceOption } from '../rules/race_options';
import { MAX_CARS } from './limits';
import { logAction, startRaceLog, type RaceLog } from './race_log';
import type { SeasonCars } from './season_cars';

export type { SeasonCars };

export interface RaceSessionSetup extends SeasonCars {
  totalCars: number;
  humanCars: number;
  botCars: number;
  raceLaps: number;
  botLevel?: BotLevel;
  seed?: number;
  options?: readonly RaceOption[] | undefined;
  /** `?sandbox`: starts in edit mode. */
  sandbox?: boolean;
  /** The page is here for the race's start, not a reload, a rejoin or a replay: it gets the start lights (#388). */
  raceBegins?: 'solo' | 'online' | undefined;
}

export type CarFrame = 'turn' | 'mine' | 'other';

/** The local car gained a place with its own move, or another car's move took one. */
export type Pass = 'overtake' | 'overtaken';

/** The moves that leave rubber on the road (#388), and the cells the car drove on one. */
export type TireMarkKind = 'slingshot' | 'push' | 'lockup';
export interface TireMark {
  kind: TireMarkKind;
  cells: string[];
}

/** What only the scene knows, for the HUD snapshot. */
export interface HudView {
  /** The board moves nothing by itself here (less motion, replay, sandbox, e2e build): the tower does not slide. */
  still?: boolean;
  hoverCell: TrackCell | null;
  showCarsAndMoves: boolean;
  showForwardIndex: boolean;
  zoomedIn?: boolean;
  /** Page coordinates of a cell (the hover tooltip is placed there). */
  cellScreenPos: (cellId: string) => { x: number; y: number } | null;
}

/** What an online server state changed, for the scene to redraw. */
export interface ServerStateResult {
  /** The lobby's car composition changed: a fresh local race was built, every token must be respawned. */
  respawned: boolean;
  /** The server's race replaced ours. */
  applied: boolean;
}

/** One move of a car, kept to show the followed car's last lap (#135). */
export interface CarMove extends HudMove {
  /** The cells it drove through, first cell included (drivenPath): the board's trail. */
  path: string[];
  /** Where it ended, in cells from the start line (as HudCar.progress). */
  progress: number;
}

/** The move points a move spent, from the car's move cycle; null when the cycle rolled over and cleared them. */
function spentOn(prev: Car, car: Car): number | null {
  const cycle = car.moveCycle;
  return cycle.index === prev.moveCycle.index + 1
    ? (cycle.spent[prev.moveCycle.index] ?? null)
    : null;
}

const BOT_LOG_LIMIT = 1000;
const LOG_LIMIT = 30;
/** Feed lines kept, so a followed car still has LOG_LIMIT lines of its own among the others'. */
const FEED_LIMIT = 500;
/** Moves kept per car: a lap is about 7 moves, more with pit stops and short moves on empty tires. */
const MOVES_PER_CAR = 24;
/** Online: input stays locked this long after sending a turn, unless the server answers first. */
/** The path of the move the player is about to make, with how the board should draw it. */
export interface MovePreview {
  cellId: string;
  kind: 'move' | 'slingshot' | 'squeeze' | 'pit';
  cells: string[];
}

export const SERVER_WAIT_MS = 5000;
const HUD_LABELS = {
  noneTags: 'none',
  targetPrefix: 'target:',
  factorsPrefix: 'factors:',
  validTargetsPrefix: 'valid targets:'
};
const BUILD_INFO = { version: 'debug-snapshot', gitSha: __GIT_SHA__ };

export class RaceSession {
  readonly track: TrackData;
  readonly ctx: RaceContext;
  readonly sandbox: boolean;
  // Rules and race state live in the engine; the session only drives it.
  race: RaceState = {
    cars: [],
    turn: { order: [], index: 0 },
    raceLaps: 5,
    winnerCarId: null,
    seed: 0
  };
  validTargets: Map<string, TargetInfo> = new Map();
  /** Tap to move: the target cell the local player picked and has not confirmed yet. */
  private selectedCellId: string | null = null;
  editing: boolean;
  private readonly feed: FeedLine[] = [];
  readonly botDecisionLog: BotDecisionLogEntry[] = [];
  private botDecisionSeq = 1;
  private carNames = new Map<number, string>();
  private totalCars: number;
  private humanCars: number;
  private botCars: number;
  private readonly botLevel: BotLevel;
  private readonly seed: number;
  private readonly styles: PersonalityKey[];
  private readonly grid: number[] | undefined;
  private readonly options: readonly RaceOption[] | undefined;
  // Multiplayer: after sending a turn, wait for the server's race.state before accepting input.
  private awaitingServerUntil = 0;
  private moving = false;
  private backendLobbyId: string | null = null;
  private localPlayerId: string | null = null;
  private raceFinishedAnnounced = false;
  private feel = createFeelMemory();
  private feelSeededOnline = false;
  private startPending: boolean;
  /** The player's grid setup comes before the lights (#388): also when their car is not on turn yet. */
  private readonly plans: boolean;
  /** The setup confirmed before the player's first turn, played as their `setup` action when it comes. */
  private plannedSetup: Car['setup'] | null = null;
  private readonly soloStart: boolean;
  private botsHeld = false;
  // The race as data (#169): null online (the server keeps it) and once the sandbox has changed the race by hand.
  private log: RaceLog | null = null;

  constructor(track: TrackData, setup: RaceSessionSetup) {
    this.track = track;
    this.ctx = createRaceContext(track);
    this.totalCars = setup.totalCars;
    this.humanCars = setup.humanCars;
    this.botCars = setup.botCars;
    this.botLevel = setup.botLevel ?? 'normal';
    this.seed = setup.seed ?? 0;
    this.styles = setup.styles ?? [];
    this.grid = setup.grid;
    this.options = setup.options;
    setup.names?.forEach((name, i) => name && this.carNames.set(i + 1, name));
    this.sandbox = setup.sandbox === true;
    this.editing = this.sandbox;
    this.startPending = setup.raceBegins !== undefined && !this.sandbox;
    this.plans = this.startPending;
    this.soloStart = setup.raceBegins === 'solo';
    this.startRace(setup.raceLaps);
  }

  get cellMap(): Map<string, TrackCell> {
    return this.ctx.cellMap;
  }
  get cars(): Car[] {
    return this.race.cars;
  }
  get raceLaps(): number {
    return this.race.raceLaps;
  }
  get finished(): boolean {
    return this.race.winnerCarId !== null;
  }
  get winnerCarId(): number | null {
    return this.race.winnerCarId;
  }
  get activeCar(): Car {
    const { cars, turn } = this.race;
    return (cars.find((c) => c.carId === turn.order[turn.index]) ?? cars[0]) as Car;
  }
  get online(): boolean {
    return this.backendLobbyId != null;
  }

  /** The race feed as shown, oldest first: the last LOG_LIMIT lines, only the followed car's while one is (#135). */
  get logLines(): FeedLine[] {
    const lines =
      this.followedCarId === null
        ? this.feed
        : this.feed.filter((line) => line.carId === this.followedCarId);
    return lines.slice(-LOG_LIMIT);
  }

  addLog(text: string, kind: FeedKind = 'info') {
    this.pushFeed({ text, kind });
  }

  private pushFeed(line: FeedLine) {
    this.feed.push(line);
    if (this.feed.length > FEED_LIMIT) this.feed.shift();
  }

  // What the cars did between two states, as the feed says it (the same lines solo and online, #92).
  private addFeed(before: RaceState) {
    for (const line of feedLines(this.ctx, before, this.race, (car) => this.nameOf(car))) {
      this.pushFeed(line);
    }
  }

  private nameOf(car: Car): string {
    return (
      this.carNames.get(car.carId) ?? (!this.online && !car.isBot ? 'You' : `Car ${car.carId}`)
    );
  }

  // Local seats: humans first, then bots.
  private buildSeats(): RaceSeat[] {
    const seats: RaceSeat[] = [
      ...Array.from({ length: this.humanCars }, (_slot, i) => ({
        isBot: false,
        ownerId: `P${i + 1}`
      })),
      ...Array.from({ length: this.botCars }, (_slot, i) => {
        const style = this.styles[this.humanCars + i];
        return {
          isBot: true,
          ownerId: `BOT${i + 1}`,
          botLevel: this.botLevel,
          ...(style ? { style } : {})
        };
      })
    ];
    return seats.length > 0 ? seats : [{ isBot: false, ownerId: 'P1' }];
  }

  private startRace(raceLaps: number) {
    const seats = this.buildSeats();
    this.race = createRace(this.ctx, seats, raceLaps, this.seed, this.grid, this.options);
    this.log = startRaceLog(seats, raceLaps, this.seed, this.grid, this.race.options);
  }

  /** The race so far as an action log (#169); null online and after a sandbox edit, which no action describes. */
  raceLog(): RaceLog | null {
    return this.log;
  }

  /**
   * What the recap needs to be kept: the log, the car names and the finishing order (the recap's places, so a season
   * can score the race without loading the recap chunk); null when there is no log.
   */
  recapInfo(): { log: RaceLog; names: Record<number, string>; order: number[] } | null {
    if (!this.log) return null;
    return {
      log: this.log,
      order: finishOrder(this.ctx, this.race),
      names: Object.fromEntries(this.race.cars.map((car) => [car.carId, this.nameOf(car)]))
    };
  }

  private respawnForComposition(totalCars: number, humanCars: number, botCars: number) {
    this.totalCars = Math.max(1, Math.min(MAX_CARS, Math.trunc(totalCars)));
    this.humanCars = Math.max(0, Math.min(this.totalCars, Math.trunc(humanCars)));
    this.botCars = Math.max(0, Math.min(this.totalCars - this.humanCars, Math.trunc(botCars)));
    this.startRace(this.race.raceLaps);
    this.validTargets = new Map();
    this.carMoves.clear();
    this.followedCarId = null;
    this.unseen.clear();
  }

  // ---- control ---------------------------------------------------------------------------------------------------

  isAwaitingServer(): boolean {
    return Date.now() < this.awaitingServerUntil;
  }

  /**
   * The board is still playing earlier moves (the bots' and the other players' cars glide one after another, though
   * the race has already moved on): nobody may act until it has caught up. The scene sets it (`setCarsMoving`).
   */
  carsMoving(): boolean {
    return this.moving;
  }

  setCarsMoving(moving: boolean) {
    this.moving = moving;
    if (!moving) this.unseen.clear();
  }

  canControlActiveCar(): boolean {
    if (this.moving || this.botsHeld) return false;
    if (!this.online) return true;
    if (!this.localPlayerId) return false;
    if (this.isAwaitingServer()) return false;
    return this.activeCar.ownerId === this.localPlayerId;
  }

  /** The page's player may move (or, in the sandbox, drag) the car on turn. */
  controlsActive(): boolean {
    return this.editing || (this.canControlActiveCar() && !this.finished);
  }

  /**
   * The frame the board draws round a car: `turn` (on turn and yours to move), `mine` (your car, otherwise) or `other`
   * (a rival on turn).
   */
  frameOf(carId: number): CarFrame | null {
    const active = carId === this.activeCar.carId;
    if (active && this.controlsActive()) return 'turn';
    if (carId === this.localCar()?.carId) return 'mine';
    return active && !this.finished ? 'other' : null;
  }

  /** The `turn` frame pulses, unless the player asks their device for less motion. */
  framePulses(carId: number, stillMotion: boolean): boolean {
    return !stillMotion && this.frameOf(carId) === 'turn';
  }

  // The local player's car (online: their seat; solo: the first human).
  localCar(): Car | undefined {
    return this.online
      ? this.cars.find((car) => car.ownerId === this.localPlayerId)
      : this.cars.find((car) => !car.isBot);
  }

  localCanControl(): boolean {
    return !this.finished && this.canControlActiveCar() && !this.activeCar.isBot;
  }

  /** The car the setup menu is about, with the setup already chosen for it fitted. */
  setupCar(): Car {
    const car = (this.plans ? this.localCar() : undefined) ?? this.activeCar;
    if (!this.plannedSetup || car.carId !== this.localCar()?.carId) return car;
    const fitted = structuredClone(car);
    this.resources().gridSetup(fitted, structuredClone(this.plannedSetup));
    return fitted;
  }

  /** The grid setup (compound, wing) is open until the car's first turn is played. */
  canSetup(): boolean {
    const car = this.setupCar();
    if (this.finished || this.editing || car.setupLocked || car.state !== 'ACTIVE' || car.isBot) {
      return false;
    }
    // before the lights, and on a page that plans, off turn too
    if (this.plans && (this.startPending || car.carId !== this.activeCar.carId)) return true;
    return this.canControlActiveCar();
  }

  /** The player's first turn is not played yet, on a page that plans. Unlike `canSetup`, glides do not close it. */
  setupStillOpen(): boolean {
    const car = this.localCar();
    return this.plans && !this.finished && car !== undefined && !car.setupLocked;
  }

  /** Keeps a setup confirmed off turn; false when the car is on turn and the caller plays it now. */
  planSetup(setup: Car['setup']): boolean {
    const onTurn = this.setupCar().carId === this.activeCar.carId;
    this.plannedSetup = onTurn ? null : structuredClone(setup);
    return !onTurn;
  }

  /** Once, when the player's first turn has come: the setup to play before they can move. */
  takePlannedSetup(): Car['setup'] | null {
    const setup = this.plannedSetup;
    const car = this.localCar();
    if (!setup || !car || car.carId !== this.activeCar.carId) return null;
    this.plannedSetup = null;
    return car.setupLocked || this.finished ? null : setup;
  }

  /** Skip is only for a car with no move, or with the pit entry as its only one (#338). */
  canSkip(): boolean {
    return (
      !this.finished &&
      !this.editing &&
      canSkipTurn(this.ctx, this.activeCar, this.validTargets) &&
      this.activeCar.state === 'ACTIVE' &&
      this.canControlActiveCar()
    );
  }

  /**
   * Online, the server moves the car: until it answers, the car just dropped keeps the place and heading of its
   * target cell instead of sliding back to the old one. That car, while it lasts.
   */
  heldCarId(): number | null {
    return this.isAwaitingServer() ? this.activeCar.carId : null;
  }

  // ---- turns -----------------------------------------------------------------------------------------------------

  /**
   * Applies the active car's action. Solo: through the engine (which rejects anything invalid and leaves the state
   * untouched), then the bots play until a human is on turn. Online: nothing changes here; the caller sends it to
   * the server, whose race.state redraws the board, and input waits for that answer (see `awaitServer`).
   */
  applyLocal(action: RaceAction): boolean {
    this.selectedCellId = null;
    if (this.online) {
      this.awaitServer();
      return true;
    }
    const before = structuredClone(this.race);
    const result = applyAction(this.ctx, this.race, action);
    if (!result.ok) {
      this.addLog(`Action rejected (${result.reason}).`);
      return false;
    }
    if (this.log) logAction(this.log, action);
    this.addFeed(before);
    this.noteMoved(before, result.carId, result.moveSpend);
    return true;
  }

  // Locks input until the server answers; `releaseServerWait` unlocks it if it never does.
  awaitServer(): number {
    this.awaitingServerUntil = Date.now() + SERVER_WAIT_MS;
    return SERVER_WAIT_MS;
  }

  /** After SERVER_WAIT_MS: true when the server never answered and the lock was released now. */
  releaseServerWait(): boolean {
    if (this.awaitingServerUntil === 0 || Date.now() < this.awaitingServerUntil) return false;
    this.awaitingServerUntil = 0;
    return true;
  }

  /** Solo: plays the bots until a human (or nobody: race over, edit mode) is on turn. Returns the bot turns played. */
  runBots(): number {
    if (this.finished || this.editing || this.botsHeld) return 0;
    if (this.online) return 0;
    const maxBots = Math.max(1, this.cars.length);
    let steps = 0;
    while (this.activeCar.isBot && steps < maxBots && !this.finished) {
      if (!this.playBotTurn()) break;
      steps += 1;
    }
    if (steps > 0) this.selectedCellId = null;
    return steps;
  }

  private playBotTurn(): boolean {
    const car = this.activeCar;
    const turnIndex = this.race.turn.index;
    const decision = decideBotAction(this.ctx, this.race);
    const before = structuredClone(this.race);
    const result = applyAction(this.ctx, this.race, decision.action);
    if (!result.ok) {
      this.addLog(`Bot action rejected (${result.reason}).`);
      return false;
    }
    if (this.log) logAction(this.log, decision.action);
    const action = decision.action;
    this.botDecisionSeq = appendBotDecisionEntry(
      this.botDecisionLog,
      BOT_LOG_LIMIT,
      this.botDecisionSeq,
      turnIndex,
      car,
      {
        validTargets: serializeBotTargets(decision.targets),
        action:
          action.type === 'skip' || action.type === 'setup'
            ? { type: 'skip', note: decision.skipNote ?? 'no-target' }
            : { type: action.type, targetCellId: action.targetCellId, moveSpend: result.moveSpend },
        trace: serializeBotTrace(decision.trace)
      },
      result.fromCellId
    );
    this.addFeed(before);
    this.noteMoved(before, result.carId, result.moveSpend);
    return true;
  }

  /** The targets the active car is offered right now. Returns the bot turns it had to play first (solo). */
  recomputeTargets(): number {
    if (this.finished) {
      this.validTargets = new Map();
      return 0;
    }
    if (this.editing) {
      // sandbox: show what the engine offers to whoever is active, bot or not
      this.validTargets = computeTargets(this.ctx, this.race, this.activeCar);
      return 0;
    }
    if (this.online && !this.canControlActiveCar()) {
      this.validTargets = new Map();
      return 0;
    }
    let steps = 0;
    if (this.activeCar.isBot) {
      steps = this.runBots();
      if (this.activeCar.isBot) return steps;
    }
    this.validTargets = computeTargets(this.ctx, this.race, this.activeCar);
    return steps;
  }

  // ---- online ----------------------------------------------------------------------------------------------------

  // Multiplayer: the server owns the race. Replace our state with its snapshot.
  applyServerState(lobby: PublicLobby, localPlayerId: string | null): ServerStateResult {
    this.backendLobbyId = lobby.lobbyId;
    this.localPlayerId = localPlayerId;
    this.awaitingServerUntil = 0;
    let respawned = false;
    if (
      lobby.settings.totalCars !== this.totalCars ||
      lobby.settings.humanCars !== this.humanCars ||
      lobby.settings.botCars !== this.botCars
    ) {
      this.respawnForComposition(
        lobby.settings.totalCars,
        lobby.settings.humanCars,
        lobby.settings.botCars
      );
      respawned = true;
    }
    const raceState = lobby.raceState;
    if (!raceState || (lobby.status !== 'IN_RACE' && lobby.status !== 'FINISHED')) {
      return { respawned, applied: false };
    }

    this.selectedCellId = null;
    const before = this.feelSeededOnline ? this.race : null;
    this.race = toEngineRace(raceState);
    this.log = null;
    this.carNames = new Map(raceState.cars.map((car) => [car.carId, car.name]));
    if (before) {
      this.addFeed(before);
      this.noteServerMoves(before);
    }
    if (!this.feelSeededOnline) {
      // the first server state is where we join or rejoin: it seeds, it must not celebrate
      this.feelSeededOnline = true;
      this.feel = createFeelMemory();
    }
    return { respawned, applied: true };
  }

  // The cars that moved since the last state, in the order they moved in (a state can carry several turns).
  private noteServerMoves(before: RaceState) {
    // the cars stand where they stood until their own move comes up in the order
    const standing = new Map(before.cars.map((car) => [car.carId, car.cellId]));
    for (const car of carsMovedInOrder(before, this.race)) {
      const from = standing.get(car.carId) ?? null;
      const stood = before.cars.map((c) => ({ ...c, cellId: standing.get(c.carId) ?? c.cellId }));
      standing.set(car.carId, car.cellId);
      if (!this.movedCars.includes(car.carId)) this.movedCars.push(car.carId);
      if (from) {
        const prev = must(
          before.cars.find((c) => c.carId === car.carId),
          'car in the earlier state'
        );
        const path = this.drivenPath({ ...before, cars: stood }, prev, car.cellId);
        this.lastPaths.set(car.carId, path);
        this.recordMove(prev, car, path, spentOn(prev, car));
        this.holdMove(before, prev, car, this.markOf({ ...before, cars: stood }, prev, car, path));
      }
    }
  }

  // Remote and own turns alike arrive as events; the board itself redraws from race.state.
  applyTurnApplied(
    lobbyId: string,
    playerId: string,
    _action: AppliedTurnSummary,
    source?: TurnSource
  ) {
    if (this.backendLobbyId && lobbyId !== this.backendLobbyId) return;
    const car = this.cars.find((candidate) => candidate.ownerId === playerId);
    // what the turn did is said from the state diff (applyServerState); only the way it was played is not in the state
    if (car && (source === 'timeout' || source === 'force_skip')) {
      this.addLog(
        `${this.nameOf(car)} was auto-played (${source === 'timeout' ? 'timeout' : 'host skip'})`
      );
    }
  }

  // ---- moves, for the board to animate ------------------------------------------------------------------------------

  // Cars that changed cell since the board last looked, in the order they moved (a car appears once).
  private movedCars: number[] = [];

  // The cells each car drove through on its last move (drivenPath, with the cars standing where they stood then): the
  // board's trail, and "what happened while I waited". A car keeps its trail until it moves again.
  private readonly lastPaths = new Map<number, string[]>();

  // The way `car` drives to a cell in `race`: round the other cars, or straight through them when the move is a push (#331).
  private drivenPath(race: RaceState, car: Car, toCellId: string): string[] {
    const pushed = computeTargets(this.ctx, race, car).get(toCellId)?.squeezePassed;
    const others = pushed ? [] : race.cars.filter((c) => c.carId !== car.carId);
    return movePath(
      this.ctx.trackIndex,
      car.cellId,
      toCellId,
      new Set(others.map((c) => c.cellId))
    );
  }

  /** The way a car's token drives between two cells: its last move, or the one the server has not answered yet. */
  glidePath(carId: number, fromCellId: string, toCellId: string): string[] {
    const last = this.lastMovePath(carId);
    if (last[0] === fromCellId && last.at(-1) === toCellId) return last;
    const car = must(
      this.cars.find((c) => c.carId === carId),
      'car of a token'
    );
    return this.drivenPath(this.race, { ...car, cellId: fromCellId }, toCellId);
  }

  private noteMoved(before: RaceState, carId: number, moveSpend: number) {
    const car = this.cars.find((c) => c.carId === carId);
    const prev = before.cars.find((c) => c.carId === carId);
    if (!car || !prev || car.cellId === prev.cellId) return;
    if (!this.movedCars.includes(carId)) this.movedCars.push(carId);
    const path = this.drivenPath(before, prev, car.cellId);
    this.lastPaths.set(carId, path);
    this.recordMove(prev, car, path, moveSpend);
    this.holdMove(before, prev, car, this.markOf(before, prev, car, path));
  }

  // The rubber a move leaves, if any; `race` is as the car set off. A push that locks up leaves the lock-up's.
  private markOf(race: RaceState, prev: Car, car: Car, cells: string[]): TireMark | null {
    const more = (key: 'lockups' | 'slingshots') => (car[key] ?? 0) > (prev[key] ?? 0);
    const kind = more('lockups')
      ? 'lockup'
      : computeTargets(this.ctx, race, prev).get(car.cellId)?.squeezePassed
        ? 'push'
        : more('slingshots')
          ? 'slingshot'
          : null;
    return kind ? { kind, cells } : null;
  }

  // ---- overtakes (#388) ------------------------------------------------------------------------------------------

  // Moves the board has not shown yet: the car as it stood before, and what its move did to the local car's place.
  // The tower keeps the order of the cars as shown until each one arrives.
  private readonly unseen = new Map<
    number,
    { before: Car; pass?: Pass | undefined; marks: TireMark[]; pit?: Compound | undefined }
  >();

  private holdMove(before: RaceState, prev: Car, car: Car, mark: TireMark | null) {
    if (this.sandbox) return;
    const mine = this.localCar();
    const passed = passedBy(this.ctx, before, this.race, car);
    let pass: Pass | undefined;
    if (car.carId === mine?.carId) {
      if (passed.length > 0) pass = 'overtake';
    } else if (passed.some((c) => c.carId === mine?.carId)) {
      // several cars going by in one go are heard once
      if (![...this.unseen.values()].some((u) => u.pass === 'overtaken')) pass = 'overtaken';
    }
    const held = this.unseen.get(car.carId);
    const marks = [...(held?.marks ?? []), ...(mark ? [mark] : [])];
    const pit = car.pitServiced && !prev.pitServiced ? car.setup.compound : held?.pit;
    this.unseen.set(car.carId, {
      before: held?.before ?? prev,
      pass: held?.pass ?? pass,
      marks,
      pit
    });
  }

  /**
   * The board shows `carId` where it is now. Null when it had no move to show; else the overtake to play, if any, the
   * tire marks to draw, and the compound put on if the move was a pit stop.
   */
  carArrived(
    carId: number
  ): { pass?: Pass | undefined; marks: TireMark[]; pit?: Compound | undefined } | null {
    const held = this.unseen.get(carId);
    if (!held) return null;
    this.unseen.delete(carId);
    return { pass: held.pass, marks: held.marks, pit: held.pit };
  }

  // ---- following one car (#135) ----------------------------------------------------------------------------------

  // Each car's recent moves, oldest first (at most MOVES_PER_CAR): the followed car's last lap, listed and drawn.
  private readonly carMoves = new Map<number, CarMove[]>();
  private followedCarId: number | null = null;

  /** Cells from the start line, as the standings and the feed measure them (laps * spineLen + lap position). */
  private cellsFromStart(car: Car): number {
    return (
      (car.lapCount ?? 0) * this.ctx.trackIndex.spineLen +
      rankPosition(this.ctx.trackIndex, must(this.cellMap.get(car.cellId), 'cell of a car'))
    );
  }

  private readonly moveSounds = new Map<number, { points: number; tire: number; lockup?: true }>();

  /** What `carId`'s last move sounds like: its size, the tires it set off on, and whether it is the local car. */
  moveSoundOf(
    carId: number
  ): { points: number; tire: number; lockup?: true; mine: boolean } | null {
    const move = this.moveSounds.get(carId);
    return move ? { ...move, mine: carId === this.localCar()?.carId } : null;
  }

  private recordMove(prev: Car, car: Car, path: string[], moveSpend: number | null) {
    // a server state that rolled the move cycle over has no spend: the cells driven are close enough
    this.moveSounds.set(car.carId, {
      points: moveSpend ?? path.length - 1,
      tire: prev.tire,
      ...((car.lockups ?? 0) > (prev.lockups ?? 0) ? { lockup: true as const } : {})
    });
    const pit = car.tire > prev.tire || car.fuel > prev.fuel;
    const progress = this.cellsFromStart(car);
    const moves = this.carMoves.get(car.carId) ?? [];
    moves.push({
      lap: lapInProgress(car.lapCount, this.raceLaps),
      cells: Math.round(progress - this.cellsFromStart(prev)),
      moveSpend,
      tireUsed: pit ? 0 : Math.max(0, prev.tire - car.tire),
      fuelUsed: pit ? 0 : Math.max(0, prev.fuel - car.fuel),
      pit,
      path,
      progress
    });
    if (moves.length > MOVES_PER_CAR) moves.shift();
    this.carMoves.set(car.carId, moves);
  }

  /** Follows `carId` (null, the car already followed or an unknown car: follows nobody). Returns who is followed. */
  followCar(carId: number | null): number | null {
    const known = carId !== null && this.cars.some((car) => car.carId === carId);
    this.followedCarId = known && carId !== this.followedCarId ? carId : null;
    return this.followedCarId;
  }

  get followed(): number | null {
    return this.followedCarId;
  }

  /** The moves `carId` made over its last lap: those that ended less than a lap behind where it is now. */
  lastLapMoves(carId: number): CarMove[] {
    const car = this.cars.find((c) => c.carId === carId);
    if (!car) return [];
    const since = this.cellsFromStart(car) - this.ctx.trackIndex.spineLen;
    return (this.carMoves.get(carId) ?? []).filter((move) => move.progress > since);
  }

  /** The followed car's last-lap moves; empty while nobody is followed. */
  followedMoves(): CarMove[] {
    return this.followedCarId === null ? [] : this.lastLapMoves(this.followedCarId);
  }

  /**
   * The tows for the board to draw: every car in a tow (its last move ended tucked in behind a car) whose leader is
   * still there. `gap` is the cells to that car (1 to DRAFT_RANGE). Once the leader has moved on there is nothing to
   * draw (a band over empty road read as a glitch): the car is still in the tow for its next move, which the card and
   * the targets' markers say. `ready` is the slingshot being open on its next move.
   */
  draftLinks(): Array<{ carId: number; gap: number; ready: boolean }> {
    const occupied = this.cars.map((c) => c.cellId);
    const links: Array<{ carId: number; gap: number; ready: boolean }> = [];
    for (const car of this.cars) {
      if ((car.draftTurns ?? 0) < 1 || car.state === 'DNF') continue;
      const ahead = draftAhead(this.ctx.trackIndex, car.cellId, occupied);
      if (ahead) {
        links.push({
          carId: car.carId,
          gap: ahead.gap,
          ready: (car.draftTurns ?? 0) >= DRAFT_SLINGSHOT_TURNS
        });
      }
    }
    return links;
  }

  /** The cells `carId` drove through on its last move, first cell included; empty before it has moved. */
  lastMovePath(carId: number): string[] {
    return this.lastPaths.get(carId) ?? [];
  }

  /**
   * The path of the move the player is about to make, for the board to draw: the picked (tapped) target, else the one
   * under the pointer (hovered or dragged over), when it is one of the car's targets. Null when there is none.
   */
  previewFor(hoverCellId: string | null): MovePreview | null {
    if (this.editing || !this.localCanControl()) return null;
    const cellId = this.selectedTarget()?.cellId ?? hoverCellId;
    const info = cellId ? this.validTargets.get(cellId) : undefined;
    if (!cellId || !info) return null;
    const kind: MovePreview['kind'] = info.isPitTrigger
      ? 'pit'
      : info.squeezePassed
        ? 'squeeze'
        : info.slingshot
          ? 'slingshot'
          : 'move';
    return {
      cellId,
      kind,
      cells: this.drivenPath(this.race, this.activeCar, cellId)
    };
  }

  /** The cars that moved since the last call, in the order they moved: the board glides them one after another. */
  drainMoves(): number[] {
    const moved = this.movedCars;
    this.movedCars = [];
    return moved;
  }

  // ---- feel ------------------------------------------------------------------------------------------------------

  /** Lap toasts, finish and sounds for what changed since the last call (nothing on the first one). */
  drainFeel(): FeelEvent[] {
    const events = detectFeel(this.feel, {
      myCarId: this.localCar()?.carId ?? null,
      raceLaps: this.raceLaps,
      finished: this.finished,
      canControl: this.localCanControl(),
      cars: this.cars.map((car) => ({
        carId: car.carId,
        lapCount: car.lapCount ?? 0,
        cellId: car.cellId,
        tire: car.tire,
        fuel: car.fuel,
        setup: car.setup,
        slingshots: car.slingshots ?? 0,
        lockups: car.lockups ?? 0,
        draftTurns: car.draftTurns ?? 0
      }))
    });
    // a lap or a finish drowns the plain move click
    const loud = events.some((e) => e.type !== 'move');
    return events.filter((event) => !(event.type === 'move' && loud));
  }

  /**
   * True once, when the start lights should play: after the player's grid setup panel (`offered`) has closed.
   */
  takeStart(panel: { offered: boolean; open: boolean }): boolean {
    if (!this.startPending || panel.open || this.finished) return false;
    if (!this.localCar() || (!panel.offered && this.canSetup())) return false;
    this.startPending = false;
    return true;
  }

  /** Solo, bots ahead of the player at the start: they wait for the green light. Online nothing ever waits. */
  holdBots() {
    this.botsHeld = this.startPending && this.soloStart && this.activeCar.isBot;
  }

  /** True when bots were waiting: the board has to let them play now. */
  releaseBots(): boolean {
    const held = this.botsHeld;
    this.botsHeld = false;
    return held;
  }

  /** True once, the first time this is asked after the race finished. */
  takeFinish(): boolean {
    if (!this.finished || this.raceFinishedAnnounced) return false;
    this.raceFinishedAnnounced = true;
    return true;
  }

  // ---- HUD -------------------------------------------------------------------------------------------------------

  moveSpendOf(info: TargetInfo, targetLaneIndex: number): number {
    const fromLaneIndex = this.cellMap.get(this.activeCar.cellId)?.laneIndex ?? targetLaneIndex;
    return info.moveSpend ?? computeMoveSpend(info.distance, fromLaneIndex, targetLaneIndex);
  }

  /** What the move leaves, rounded as the engine does: a tenth decides on which side of a mark it is. */
  resourcesAfter(info: TargetInfo) {
    return {
      tire: Math.max(0, roundWear(this.activeCar.tire - info.tireCost)),
      fuel: Math.max(0, roundWear(this.activeCar.fuel - info.fuelCost))
    };
  }

  /**
   * How the board marks one of the active car's targets: its kind, whether it keeps the tow or runs a resource low, and a
   * "+1" when only the slingshot puts it in reach.
   */
  markerOf(
    cell: TrackCell,
    info: TargetInfo
  ): {
    shape: 'move' | 'slingshot' | 'push' | 'pit';
    tow: boolean;
    corner?: boolean;
    risk: 'none' | 'low' | 'empty';
    plusOne: boolean;
    /** A push target's lock-up odds, in percent (#271). */
    lockup?: number;
  } {
    // the way to a stop, which refills both, so no warning (the step into the pits does cost tire and fuel)
    if (info.isPitTrigger || cell.tags?.includes('PIT_ENTRY')) {
      return { shape: 'pit', tow: false, risk: 'none', plusOne: false };
    }
    const left = this.resourcesAfter(info);
    const low = (['tire', 'fuel'] as const).some((r) => resourceLevel(r, left[r]) === 'crit');
    return {
      shape: info.squeezePassed ? 'push' : info.slingshot ? 'slingshot' : 'move',
      tow: this.endsTucked(cell.id),
      ...(info.cornerTire !== undefined ? { corner: true } : {}),
      ...(info.pushRisk !== undefined ? { lockup: info.pushRisk } : {}),
      // the pit lane is driven for free and ends at a stop: nothing to warn about there
      risk:
        cell.laneIndex === PIT_LANE
          ? 'none'
          : left.tire <= 0 || left.fuel <= 0
            ? 'empty'
            : low
              ? 'low'
              : 'none',
      // out and back into the own lane is no gain in reach: a push gets to those cells without the slingshot
      plusOne:
        info.slingshotOnly === true &&
        cell.laneIndex !== this.cellMap.get(this.activeCar.cellId)?.laneIndex
    };
  }

  // The active car with `setup` fitted: on the grid the tank is the fuel load, at a stop it is topped up to it.
  private afterFitting(setup: Car['setup']): Pick<Car, 'tire' | 'fuel' | 'setup'> {
    const car = {
      tire: this.setupCar().tire,
      fuel: this.setupCar().fuel,
      setup: this.setupCar().setup
    };
    if (this.canSetup()) this.resources().gridSetup(car, setup);
    else this.resources().pitService(car, structuredClone(setup));
    return { ...car, tire: 100 };
  }

  // Stint after the fitting (fresh tires, the fuel the rules give) for each compound at the wings and psi being set.
  pitStints(setup: Car['setup']): PitStints {
    const spineLen = this.ctx.trackIndex.spineLen;
    const fitted = this.afterFitting(setup);
    const at = (compound: Compound) =>
      stintEstimate({ ...fitted, setup: { ...setup, compound } }, spineLen, this.resources());
    return { hard: at('hard'), medium: at('medium'), soft: at('soft') };
  }

  /** The move points a cycle holds for this setup (the setup menu shows it as pace). */
  paceOf(setup: Car['setup']): number {
    return this.resources().cycleBudget(this.afterFitting(setup));
  }

  /** The line under the fuel row: where the tank ends up, how far it goes and how long it is heavy. */
  fuelNote(setup: Car['setup']): string {
    const resources = this.resources();
    const fitted = this.afterFitting(setup);
    const perCell = wearPerCell(setup, resources).fuel;
    const laps = (cells: number) => (cells / this.ctx.trackIndex.spineLen).toFixed(1);
    const heavy = isHeavy(fitted)
      ? `heavy ${laps((fitted.fuel - HEAVY_FUEL) / perCell)} laps`
      : 'not heavy';
    const refuel = this.canSetup() ? '' : `refuels to ${Math.round(fitted.fuel)}% · `;
    return `${refuel}${laps(fitted.fuel / perCell)} laps at 8s · ${heavy}`;
  }

  /** The setup the bots would take for what is left of the race (the Suggested button of the setup panel). */
  suggestedSetup(): Car['setup'] {
    const plan = this.plan();
    // on the grid, exactly what createRace gave the car: the same from every row
    if (this.canSetup()) return bestSetup(this.raceLaps * plan.spineLen, plan);
    return pitSetupFor(this.setupCar(), this.cellMap, plan);
  }

  private resources() {
    return resourcesOf(this.race, this.ctx.trackIndex);
  }

  private plan(): BotPlanContext {
    return buildPlanContext(this.ctx.trackIndex, this.raceLaps, this.resources());
  }

  /**
   * True when the active car would end its move on `cellId` tucked in behind a car (1 to DRAFT_RANGE cells ahead in that
   * lane, the cars where they stand now): the move that keeps or starts the tow. The rule reads it after the move.
   */
  endsTucked(cellId: string): boolean {
    const others = this.cars.filter((c) => c.carId !== this.activeCar.carId).map((c) => c.cellId);
    return draftAhead(this.ctx.trackIndex, cellId, others) !== null;
  }

  /** What the HUD shows for one target: the move and the tire and fuel it leaves (hover tooltip, tap card). */
  private targetHud(
    cell: TrackCell,
    target: TargetInfo,
    pos: { x: number; y: number } | null
  ): HudHover | null {
    if (!pos) return null;
    // Pit cells are free, so out of the pits the fuel per cell driven says nothing about the track.
    const fromPits = this.cellMap.get(this.activeCar.cellId)?.laneIndex === PIT_LANE;
    const { tire, setup } = this.activeCar;
    const wornCap = loweredTireCap(tire, { ...this.resourcesAfter(target), setup });
    return {
      ...pos,
      distance: target.distance,
      moveSpend: this.moveSpendOf(target, cell.laneIndex),
      tireCost: target.tireCost,
      fuelCost: target.fuelCost,
      isPit: target.isPitTrigger,
      ...(target.squeezePassed ? { squeezePassed: target.squeezePassed } : {}),
      ...(target.laneChanges ? { laneChanges: target.laneChanges } : {}),
      ...(target.drafted ? { drafted: true } : {}),
      ...(target.slingshot ? { slingshot: true } : {}),
      ...(target.slingshotCell ? { slingshotCell: true } : {}),
      ...(this.endsTucked(cell.id) ? { tucksIn: true } : {}),
      ...(target.bendTire ? { bendTire: target.bendTire } : {}),
      ...(target.cornerTire ? { cornerTire: target.cornerTire } : {}),
      ...(target.pushRisk !== undefined ? { pushRisk: target.pushRisk } : {}),
      ...(target.pushBend ? { pushBend: true } : {}),
      ...(wornCap !== null ? { wornCap } : {}),
      tireBefore: tire,
      fuelBefore: this.activeCar.fuel,
      ...(target.distance > 0 && !fromPits
        ? { fuelPerCell: target.fuelCost / target.distance }
        : {})
    };
  }

  // ---- tap to move ---------------------------------------------------------------------------------------------

  /** Picks one of the active car's targets to confirm later. False (and nothing picked) when the player may not. */
  selectTarget(cellId: string): boolean {
    if (this.editing || !this.localCanControl() || !this.validTargets.has(cellId)) {
      this.selectedCellId = null;
      return false;
    }
    this.selectedCellId = cellId;
    return true;
  }

  clearSelection() {
    this.selectedCellId = null;
  }

  /** The picked target while it is still one the local player may play; a stale pick is dropped. */
  selectedTarget(): { cellId: string; info: TargetInfo } | null {
    const cellId = this.selectedCellId;
    const info = cellId ? this.validTargets.get(cellId) : undefined;
    if (!cellId || !info || this.editing || !this.localCanControl()) {
      this.selectedCellId = null;
      return null;
    }
    return { cellId, info };
  }

  // Bots only (a human's driver is never shown); a pinned one (a season's, #273) shows as it is; seed 0 is the neutral
  // baseline, nothing to show.
  private driverOf(car: Car): Personality | null {
    if (!car.isBot) return null;
    if (car.botLevel === 'hard') return PERSONALITIES.adaptive;
    if (car.style) return personalityFor(car.style);
    return this.race.seed ? personalityOf(this.race.seed, car.carId) : null;
  }

  private hudCar(car: Car): HudCar {
    const index = this.cars.findIndex((c) => c.carId === car.carId); // `car` may be the fitted copy
    const driver = this.driverOf(car);
    return {
      carId: car.carId,
      name: this.nameOf(car),
      color: carColor(index),
      isBot: car.isBot,
      ...(driver ? { style: driver.label } : {}),
      ...(driver?.line ? { styleLine: driver.line } : {}),
      lap: lapInProgress(car.lapCount, this.raceLaps),
      finished: hasFinishedRace(car.lapCount, this.raceLaps),
      // the display's own measure (lap position, as the standings): the bots keep progressOf, which they are tuned on
      progress: this.cellsFromStart(car),
      fwd: this.cellMap.get(car.cellId)?.forwardIndex ?? -1,
      tire: car.tire,
      fuel: car.fuel,
      compound: car.setup.compound,
      wing: car.setup.wing,
      state: car.state,
      pitTurns: car.pitTurnsRemaining,
      cycle: [...car.moveCycle.spent],
      cycleIndex: car.moveCycle.index,
      remaining: getRemainingBudget(car.moveCycle, this.resources().cycleBudget(car)),
      budget: this.resources().cycleBudget(car),
      pitServiced: car.pitServiced,
      // tucked in: the car ended its last move behind a car, so its next move is in the tow (the leader may be gone)
      drafting: (car.draftTurns ?? 0) >= 1,
      draftTurns: car.draftTurns ?? 0,
      stint: stintEstimate(car, this.ctx.trackIndex.spineLen, this.resources()),
      advice: pitAdvice(car, must(this.cellMap.get(car.cellId), 'cell of a car'), this.plan()),
      cap: this.resources().moveCap(car),
      heavy: isHeavy(car),
      pace: sustainablePace(car, must(this.cellMap.get(car.cellId), 'cell of a car'), this.plan())
    };
  }

  // One plain snapshot for the DOM HUD (src/ui/hud.ts); null before there is a car.
  hudSnapshot(view: HudView): HudSnapshot | null {
    if (this.cars.length === 0) return null;
    const mine = this.localCar();
    const standingsOf = (cars: Car[]) =>
      sortCarsByProgress(cars, this.cellMap, {
        turnOrder: this.race.turn.order,
        trackIndex: this.ctx.trackIndex
      });
    const ordered = standingsOf(this.cars);
    // while cars glide, the tower still shows those that have not arrived where they were
    const tower =
      !view.still && this.moving && this.unseen.size > 0
        ? standingsOf(this.cars.map((c) => this.unseen.get(c.carId)?.before ?? c)).map(
            (c) => c.carId
          )
        : undefined;
    const { hoverCell } = view;
    const selected = this.selectedTarget();
    const selectedCell = selected ? this.cellMap.get(selected.cellId) : undefined;
    const selection =
      selected && selectedCell && view.showCarsAndMoves
        ? this.targetHud(selectedCell, selected.info, view.cellScreenPos(selectedCell.id))
        : null;
    // while a target is picked, its card replaces the hover tooltip (on a phone the last tap would hover it too)
    const target = hoverCell && !selection ? this.validTargets.get(hoverCell.id) : undefined;
    const hover =
      hoverCell && target && view.showCarsAndMoves
        ? this.targetHud(hoverCell, target, view.cellScreenPos(hoverCell.id))
        : null;
    const boxedIn =
      this.canSkip() && [...this.validTargets.values()].some((t) => t.squeezePassed !== undefined);
    return {
      raceLaps: this.raceLaps,
      spineLen: this.ctx.trackIndex.spineLen,
      finished: this.finished,
      winnerCarId: this.winnerCarId,
      myCarId: mine?.carId ?? null,
      activeCarId: this.activeCar.carId,
      toPlay: this.race.turn.order.slice(this.race.turn.index),
      canControl: this.localCanControl(),
      canSkip: this.canSkip(),
      canSetup: this.canSetup(),
      zoomedIn: view.zoomedIn ?? false,
      carsMoving: this.moving,
      ...(this.botsHeld ? { getReady: true } : {}),
      ...(tower ? { tower } : {}),
      ...(view.still ? { still: true } : {}),
      cars: ordered.map((car) =>
        this.hudCar(this.plannedSetup && car.carId === mine?.carId ? this.setupCar() : car)
      ),
      ...(this.sandbox ? { sandbox: this.editing ? ('edit' as const) : ('play' as const) } : {}),
      boxedIn,
      // push targets are never a reason not to skip (#271)
      pitOrSkip: [...this.validTargets.values()].some((t) => !t.push) && this.canSkip() && !boxedIn,
      pitLaneBlocked:
        this.validTargets.size === 0 &&
        this.activeCar.state === 'ACTIVE' &&
        this.cellMap.get(this.activeCar.cellId)?.laneIndex === PIT_LANE,
      pitExitBlocked: this.cellMap.get(this.activeCar.cellId)?.tags?.includes('PIT_EXIT') ?? false,
      hover,
      selection,
      ...(hover || selection
        ? {
            movesAt: [...this.validTargets.keys()]
              .map((cellId) => view.cellScreenPos(cellId))
              .filter((at) => at !== null)
          }
        : {}),
      debugText: view.showForwardIndex ? this.makeHudText(hoverCell) : null,
      log: this.logLines.map(({ text, kind, carId }) => ({
        text,
        kind,
        mine: carId !== undefined && carId === mine?.carId
      })),
      follow:
        this.followedCarId === null
          ? null
          : {
              carId: this.followedCarId,
              moves: this.followedMoves().map(
                ({ lap, cells, moveSpend, tireUsed, fuelUsed, pit }): HudMove => ({
                  lap,
                  cells,
                  moveSpend,
                  tireUsed,
                  fuelUsed,
                  pit
                })
              )
            }
    };
  }

  private makeHudText(cell: TrackCell | null): string {
    if (!cell) {
      const activeStatus = [
        `Active: Car ${this.activeCar.carId}`,
        `Lap: ${lapInProgress(this.activeCar.lapCount, this.raceLaps)}/${this.raceLaps}`,
        `Tire: ${this.activeCar.tire}%`,
        `Fuel: ${this.activeCar.fuel}%`
      ].join('\n');
      return [activeStatus, `${HUD_LABELS.validTargetsPrefix} ${this.validTargets.size}`].join(
        '\n'
      );
    }

    const tags = (cell.tags ?? []).join(', ') || HUD_LABELS.noneTags;
    const targetInfo = this.validTargets.get(cell.id);
    const factors = targetInfo ? setupFactors(this.activeCar.setup) : null;
    const targetLine = targetInfo
      ? `${HUD_LABELS.targetPrefix} d${targetInfo.distance}  tire-${targetInfo.tireCost} (bend ${targetInfo.bendTire ?? 0})  fuel-${targetInfo.fuelCost}${targetInfo.isPitTrigger ? '  PIT' : ''}`
      : null;
    const factorLine = factors
      ? `${HUD_LABELS.factorsPrefix} aeroT x${factors.aeroTire.toFixed(2)}  aeroF x${factors.aeroFuel.toFixed(2)}`
      : null;
    return [
      `cell: ${cell.id}`,
      `zone: ${cell.zoneIndex}  lane: ${cell.laneIndex}`,
      `lap: ${lapInProgress(this.activeCar.lapCount, this.raceLaps)}  fwd: ${cell.forwardIndex}`,
      `tags: ${tags}`,
      `next: ${cell.next.length}`,
      ...(targetLine ? [targetLine] : []),
      ...(factorLine ? [factorLine] : []),
      `${HUD_LABELS.validTargetsPrefix} ${this.validTargets.size}`
    ].join('\n');
  }

  // ---- debug -----------------------------------------------------------------------------------------------------

  debugSnapshot() {
    return buildGameDebugSnapshot({
      buildInfo: BUILD_INFO,
      track: this.track,
      cellMap: this.cellMap,
      cars: this.cars,
      activeCar: this.activeCar,
      validTargets: this.validTargets,
      botDecisionCount: this.botDecisionLog.length,
      resources: this.resources(),
      seed: this.race.seed
    });
  }

  botDecisionSnapshot(shortMode = false) {
    return buildBotDecisionSnapshot(BUILD_INFO, this.track.trackId, this.botDecisionLog, shortMode);
  }

  // ---- sandbox (`?sandbox`) --------------------------------------------------------------------------------------
  // After every edit the caller redraws, and nothing celebrates (a teleported car is no lap, no overtake).

  sandboxSnapshot(): SandboxSnapshot {
    const car = this.activeCar;
    return {
      editing: this.editing,
      activeCarId: car.carId,
      carIds: this.cars.map((c) => c.carId),
      raceLaps: this.raceLaps,
      car: {
        cellId: car.cellId,
        lapCount: car.lapCount ?? 0,
        tire: car.tire,
        fuel: car.fuel,
        compound: car.setup.compound,
        wing: car.setup.wing,
        fuelLoad: car.setup.fuelLoad ?? 100,
        budgetLeft: budgetLeftOf(car, this.resources()),
        draftTurns: car.draftTurns ?? 0,
        isBot: car.isBot,
        botLevel: car.botLevel ?? 'normal'
      }
    };
  }

  resetFeel() {
    this.feel = createFeelMemory();
  }

  sandboxEdit(carId: number, edit: CarEdit) {
    const refused = editCar(this.ctx, this.race, carId, edit);
    if (refused) this.addLog(refused);
    else this.log = null;
    this.resetFeel();
    this.carMoves.clear(); // a teleport is no move: the history starts over from the edited position
  }

  // A drop on a free cell moves the car, on another car swaps them; away from any cell the car goes back.
  sandboxDrop(carId: number, cellId: string | null) {
    const refused = cellId ? placeCar(this.ctx, this.race, carId, cellId) : null;
    if (refused) this.addLog(refused);
    else if (cellId) this.log = null;
    this.resetFeel();
    this.carMoves.clear();
  }

  /** False when nothing changed (already active, or no such car). */
  sandboxSelect(carId: number): boolean {
    if (carId === this.activeCar.carId || !setActiveCar(this.race, carId)) return false;
    this.log = null;
    this.resetFeel();
    return true;
  }

  setEditing(editing: boolean) {
    this.editing = editing;
    this.selectedCellId = null;
    this.addLog(editing ? 'Sandbox: editing.' : 'Sandbox: playing from here.');
    this.resetFeel();
  }

  // Puts a "Copy debug" snapshot in place. With `play` in it (a link made to be tried, tools/position_link.ts) the race
  // goes on from there at once: no edit mode, and no grid setup in the middle of a race.
  loadPosition(text: string) {
    let snapshot: unknown;
    try {
      snapshot = JSON.parse(text);
    } catch {
      this.addLog('Load refused: not JSON.');
      return;
    }
    const refused = restorePosition(this.ctx, this.race, snapshot);
    if (!refused) {
      this.carMoves.clear();
      this.log = null;
      if ((snapshot as { play?: boolean }).play === true) {
        for (const car of this.cars) car.setupLocked = true;
        this.setEditing(false);
      }
    }
    this.addLog(refused ? `Load refused: ${refused}` : 'Position loaded.');
  }
}
