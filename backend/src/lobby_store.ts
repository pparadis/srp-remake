import { raceOptions } from '../../src/game/rules/race_options';
import { randomInt, randomUUID } from 'node:crypto';
import {
  activeSeatIndex,
  applyAction,
  createRace,
  decideBotAction,
  getActiveCar,
  type ApplyResult,
  type BotTurnDecision
} from '../../src/game/race/race_engine';
import { normalizeChatText } from '../../src/game/chat_text';
import { logAction, startRaceLog, type RaceLog } from '../../src/game/race/race_log';
import { must } from '../../src/game/must';
import { MAX_SEED, normalizeSeed, sentStyle } from '../../src/game/systems/bot_style';
import type { BotPolicy } from '../../src/game/systems/bot_system';
import { MAX_CARS, MAX_RACE_LAPS } from '../../src/game/race/limits';
import { finishOrder } from '../../src/game/systems/race_recap';
import {
  forfeitUnfinished,
  isSeasonFinished,
  newSeason,
  nextRaceIndex,
  recordResult,
  renameDrivers,
  seasonGrid,
  startSeasonRace,
  type Season
} from '../../src/game/season';
import { getRaceContext, knownTrackIds } from './tracks.js';
import type {
  ChatMessage,
  Lobby,
  LobbyPlayer,
  RaceCarState,
  RaceSeatInfo,
  RaceState,
  ServerRace,
  TurnSubmitAction,
  LobbySettings,
  LobbyTerminationReason,
  PublicLobby,
  PublicLobbyPlayer
} from './types.js';
import { BOT_LEVEL_CHOICES, TURN_TIMER_CHOICES } from './types.js';

// Messages a lobby keeps (and a socket gets on connect), and the pause a player needs between two.
export const CHAT_HISTORY = 50;
const CHAT_INTERVAL_MS = 1000;

const DEFAULT_SETTINGS: LobbySettings = {
  trackId: 'oval16_3lanes',
  totalCars: 4,
  humanCars: 1,
  botCars: 3,
  raceLaps: 5,
  turnTimerSec: 60,
  botLevel: 'normal',
  season: false
};

function clampInt(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.trunc(value)));
}

function normalizeSettings(
  input: Partial<LobbySettings> | undefined,
  base = DEFAULT_SETTINGS
): LobbySettings {
  const trackId = input?.trackId?.trim() || base.trackId;
  if (!getRaceContext(trackId)) {
    throw new LobbyError(
      400,
      `Unknown trackId "${trackId}" (available: ${knownTrackIds().join(', ')}).`
    );
  }
  let humanCars = clampInt(input?.humanCars ?? base.humanCars, 0, MAX_CARS);
  let botCars = clampInt(input?.botCars ?? base.botCars, 0, MAX_CARS);

  if (humanCars + botCars === 0) {
    humanCars = 1;
    botCars = 0;
  }

  let totalCars = clampInt(input?.totalCars ?? humanCars + botCars, 1, MAX_CARS);
  humanCars = Math.min(humanCars, totalCars);
  botCars = Math.min(botCars, totalCars - humanCars);
  totalCars = humanCars + botCars;

  const raceLaps = clampInt(input?.raceLaps ?? base.raceLaps, 1, MAX_RACE_LAPS);
  const requestedTimer = input?.turnTimerSec ?? base.turnTimerSec;
  const turnTimerSec = TURN_TIMER_CHOICES.find((choice) => choice === requestedTimer);
  if (turnTimerSec === undefined) {
    throw new LobbyError(400, `turnTimerSec must be one of ${TURN_TIMER_CHOICES.join(', ')}.`);
  }
  const requestedLevel = input?.botLevel ?? base.botLevel;
  const botLevel = BOT_LEVEL_CHOICES.find((choice) => choice === requestedLevel);
  if (botLevel === undefined) {
    throw new LobbyError(400, `botLevel must be one of ${BOT_LEVEL_CHOICES.join(', ')}.`);
  }
  const season = input?.season ?? base.season;
  const options = raceOptions(input?.options ?? base.options);
  return {
    trackId,
    totalCars,
    humanCars,
    botCars,
    raceLaps,
    turnTimerSec,
    botLevel,
    season,
    ...(options ? { options } : {})
  };
}

// What a championship fixes once it runs (#273): the field, the level, and the track and laps (the calendar's).
const SEASON_FIXED = [
  'totalCars',
  'humanCars',
  'botCars',
  'botLevel',
  'trackId',
  'raceLaps',
  'season',
  'options'
] as const;

// A seat the lobby may take back while it waits: a guest who left or closed the tab. Never the host.
function isAbsentGuest(player: LobbyPlayer): boolean {
  return !player.isHost && !player.connected;
}

function toPublicPlayer(player: LobbyPlayer): PublicLobbyPlayer {
  return {
    playerId: player.playerId,
    name: player.name,
    connected: player.connected,
    seatIndex: player.seatIndex,
    isHost: player.isHost
  };
}

// The race seed (bot personalities and grid) is rolled here, at the boundary; the engine is pure.
// BOT_SEED pins it (tests, e2e, reproducing a race).
function newRaceSeed(): number {
  const pinned = process.env.BOT_SEED;
  return pinned !== undefined && pinned !== '' ? normalizeSeed(pinned) : randomInt(1, MAX_SEED);
}

function toPublicRaceState(lobby: Lobby): RaceState | undefined {
  const race = lobby.race;
  if (!race) return undefined;
  const { engine, seats } = race;
  return {
    trackId: lobby.settings.trackId,
    raceLaps: engine.raceLaps,
    turnIndex: race.turnIndex,
    activeSeatIndex: activeSeatIndex(engine),
    turnOrder: engine.turn.order,
    winnerCarId: engine.winnerCarId,
    seed: engine.seed,
    ...(engine.options ? { options: engine.options } : {}),
    cars: engine.cars.map((car, i): RaceCarState => ({
      ...car,
      ...(car.style ? { style: sentStyle(car.style) } : {}),
      ...must(seats[i], 'race seat')
    })),
    ...(race.turnDeadlineAt !== undefined
      ? { turnRemainingMs: Math.max(0, race.turnDeadlineAt - Date.now()) }
      : {})
  };
}

/**
 * The lobby as the clients see it. `withSeason: false` leaves the championship out: the table only changes between races,
 * and the `race.state` of every turn would carry it again to every socket (#273).
 */
export function toPublicLobby(lobby: Lobby, withSeason = true): PublicLobby {
  const publicLobby: PublicLobby = {
    lobbyId: lobby.lobbyId,
    status: lobby.status,
    hostPlayerId: lobby.hostPlayerId,
    createdAt: lobby.createdAt,
    updatedAt: lobby.updatedAt,
    revision: lobby.revision,
    settings: lobby.settings,
    players: lobby.players.map(toPublicPlayer)
  };

  if (lobby.season && withSeason) {
    publicLobby.season = {
      ...lobby.season,
      drivers: lobby.season.drivers.map((d) => (d.style ? { ...d, style: sentStyle(d.style) } : d))
    };
  }
  if (lobby.terminationReason !== undefined) {
    publicLobby.terminationReason = lobby.terminationReason;
  }
  const raceState = toPublicRaceState(lobby);
  if (raceState !== undefined) {
    publicLobby.raceState = raceState;
  }

  return publicLobby;
}

export class LobbyError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
    /** A reason a page can act on without reading the message. */
    readonly code?: string
  ) {
    super(message);
  }
}

export class LobbyStore {
  constructor(
    private readonly playerTokenTtlMs = Number.POSITIVE_INFINITY,
    private readonly maxLobbies = Number.POSITIVE_INFINITY
  ) {}

  private readonly lobbies = new Map<string, Lobby>();

  count(): number {
    return this.lobbies.size;
  }

  getLobby(lobbyId: string): Lobby | undefined {
    return this.lobbies.get(lobbyId);
  }

  allLobbies(): Lobby[] {
    return [...this.lobbies.values()];
  }

  deleteLobby(lobbyId: string): void {
    this.lobbies.delete(lobbyId);
  }

  private getLobbyOrThrow(lobbyId: string): Lobby {
    const lobby = this.lobbies.get(lobbyId);
    if (!lobby) {
      throw new LobbyError(404, `Lobby ${lobbyId} not found.`);
    }
    return lobby;
  }

  private findNextHumanSeat(lobby: Lobby, humanCars = lobby.settings.humanCars): number {
    const used = new Set(lobby.players.map((p) => p.seatIndex));
    for (let seat = 0; seat < humanCars; seat += 1) {
      if (!used.has(seat)) return seat;
    }
    throw new LobbyError(409, 'No human seats remaining in lobby settings.');
  }

  // The next race of the lobby's championship (a new championship when there is none, or it is over): the humans take
  // their names, the race is marked started, and the track and laps are the calendar's. Returns its index.
  private beginSeasonRace(lobby: Lobby): number {
    const { humanCars, botCars, botLevel, options } = lobby.settings;
    let season = lobby.season;
    if (!season || isSeasonFinished(season)) {
      season = newSeason(
        newRaceSeed(),
        botCars,
        botLevel,
        Date.now(),
        humanCars,
        randomUUID(),
        options
      );
    }
    const index = must(nextRaceIndex(season), 'next race of the championship');
    const names = Object.fromEntries(lobby.players.map((p) => [p.seatIndex + 1, p.name]));
    lobby.season = startSeasonRace(renameDrivers(season, names), index);
    const race = must(lobby.season.races[index], 'race of the championship');
    lobby.settings = { ...lobby.settings, trackId: race.trackId, raceLaps: race.raceLaps };
    return index;
  }

  private buildInitialRace(lobby: Lobby): ServerRace {
    const seasonIndex = lobby.settings.season ? this.beginSeasonRace(lobby) : undefined;
    if (seasonIndex === undefined) delete lobby.season;
    const season = lobby.season;
    const seasonRace = season && seasonIndex !== undefined ? season.races[seasonIndex] : undefined;
    const ctx = getRaceContext(lobby.settings.trackId);
    if (!ctx) {
      throw new LobbyError(400, `Unknown trackId "${lobby.settings.trackId}".`);
    }
    const playersBySeat = new Map<number, LobbyPlayer>();
    for (const player of lobby.players) {
      playersBySeat.set(player.seatIndex, player);
    }

    let botCounter = 0;
    const seats = Array.from(
      { length: lobby.settings.totalCars },
      (_seat, seatIndex): RaceSeatInfo => {
        const player = playersBySeat.get(seatIndex);
        if (!player) botCounter += 1;
        return {
          seatIndex,
          playerId: player?.playerId ?? null,
          // a championship's bots keep their names, and so does a human seat nobody sits in
          name: player?.name ?? season?.drivers[seatIndex]?.name ?? `Bot ${botCounter}`
        };
      }
    );

    const raceSeats = seats.map((seat) => {
      const style = season?.drivers[seat.seatIndex]?.style;
      return {
        isBot: seat.playerId === null,
        ownerId: seat.playerId ?? `BOT${seat.seatIndex + 1}`,
        botLevel: lobby.settings.botLevel,
        ...(style && seat.playerId === null ? { style } : {})
      };
    });
    const seed = seasonRace?.seed ?? newRaceSeed();
    const grid = season && seasonIndex !== undefined ? seasonGrid(season, seasonIndex) : undefined;
    const engine = createRace(
      ctx,
      raceSeats,
      lobby.settings.raceLaps,
      seed,
      grid,
      lobby.settings.options
    );
    const log = startRaceLog(raceSeats, lobby.settings.raceLaps, seed, grid, engine.options);
    return {
      engine,
      log,
      seats,
      turnIndex: 0,
      ...(seasonIndex === undefined ? {} : { seasonIndex })
    };
  }

  findPlayerByToken(lobby: Lobby, playerToken: string): LobbyPlayer | undefined {
    const now = Date.now();
    return lobby.players.find((p) => {
      if (p.playerToken !== playerToken) return false;
      if (p.tokenRevoked) return false;
      return now - p.tokenIssuedAt <= this.playerTokenTtlMs;
    });
  }

  // The one place that answers "who is asking" for a route or a store method: 404, then 401, then (host) 403. A state
  // check (409) always comes after, so a stranger learns nothing about the race (#208). `onInvalidToken` is for a route
  // that logs the rejection.
  requirePlayer(
    lobbyId: string,
    playerToken: string,
    onInvalidToken?: () => void
  ): { lobby: Lobby; player: LobbyPlayer } {
    const lobby = this.getLobbyOrThrow(lobbyId);
    const player = this.findPlayerByToken(lobby, playerToken);
    if (!player) {
      onInvalidToken?.();
      throw new LobbyError(401, 'Invalid player token for this lobby.');
    }
    return { lobby, player };
  }

  requireHost(lobbyId: string, playerToken: string, notHostMessage: string): Lobby {
    const { lobby, player } = this.requirePlayer(lobbyId, playerToken);
    if (!player.isHost) {
      throw new LobbyError(403, notHostMessage);
    }
    return lobby;
  }

  // `resume`: a championship kept by the race store (#273): the lobby takes its field, level and next race, and its seats
  // keep their points (whoever sits in a seat inherits them).
  createLobby(
    hostName: string,
    rawSettings?: Partial<LobbySettings>,
    resume?: Season
  ): { lobby: Lobby; host: LobbyPlayer } {
    if (this.lobbies.size >= this.maxLobbies) {
      throw new LobbyError(503, 'Server is full');
    }
    const trimmedName = hostName.trim();
    if (trimmedName.length === 0) {
      throw new LobbyError(400, 'Host name is required.');
    }

    const now = Date.now();
    const next = resume ? resume.races[nextRaceIndex(resume) ?? 0] : undefined;
    const humanCars = resume?.drivers.filter((d) => d.human).length ?? 0;
    const settings = normalizeSettings(
      resume && next
        ? {
            ...rawSettings,
            trackId: next.trackId,
            raceLaps: next.raceLaps,
            humanCars,
            botCars: resume.drivers.length - humanCars,
            totalCars: resume.drivers.length,
            botLevel: resume.botLevel,
            options: resume.options ?? [],
            season: true
          }
        : rawSettings
    );
    if (settings.humanCars < 1) {
      throw new LobbyError(400, 'humanCars must be >= 1 for a host seat.');
    }

    const lobbyId = randomUUID();
    const host: LobbyPlayer = {
      playerId: randomUUID(),
      name: trimmedName,
      connected: true,
      seatIndex: 0,
      isHost: true,
      playerToken: randomUUID(),
      tokenIssuedAt: now,
      tokenRevoked: false
    };

    const lobby: Lobby = {
      lobbyId,
      status: 'WAITING',
      hostPlayerId: host.playerId,
      createdAt: now,
      updatedAt: now,
      revision: 0,
      settings,
      players: [host],
      ...(resume ? { season: resume } : {}),
      chat: [],
      chatSeq: 0
    };

    this.lobbies.set(lobbyId, lobby);
    return { lobby, host };
  }

  joinLobby(
    lobbyId: string,
    name: string | undefined,
    playerToken: string | undefined
  ): { lobby: Lobby; player: LobbyPlayer; isReconnect: boolean } {
    const lobby = this.getLobbyOrThrow(lobbyId);
    if (playerToken) {
      const existing = this.findPlayerByToken(lobby, playerToken);
      if (!existing) {
        throw new LobbyError(401, 'Invalid player token for this lobby.');
      }
      existing.connected = true;
      if (name?.trim()) {
        existing.name = name.trim();
      }
      lobby.updatedAt = Date.now();
      return { lobby, player: existing, isReconnect: true };
    }

    if (lobby.status !== 'WAITING') {
      throw new LobbyError(409, 'New players can only join while lobby is waiting.');
    }

    const trimmedName = name?.trim() ?? '';
    if (trimmedName.length === 0) {
      throw new LobbyError(400, 'Player name is required for a new join.');
    }

    // With every seat taken, the newcomer takes an absent guest's (the lowest): that guest's token stops working.
    if (lobby.players.length >= lobby.settings.humanCars) {
      const [absent] = lobby.players
        .filter(isAbsentGuest)
        .sort((a, b) => a.seatIndex - b.seatIndex);
      if (!absent) {
        throw new LobbyError(409, 'Lobby human seats are full.');
      }
      lobby.players.splice(lobby.players.indexOf(absent), 1);
    }

    const player: LobbyPlayer = {
      playerId: randomUUID(),
      name: trimmedName,
      connected: true,
      seatIndex: this.findNextHumanSeat(lobby),
      isHost: false,
      playerToken: randomUUID(),
      tokenIssuedAt: Date.now(),
      tokenRevoked: false
    };

    lobby.players.push(player);
    lobby.updatedAt = Date.now();
    return { lobby, player, isReconnect: false };
  }

  setPlayerConnected(
    lobbyId: string,
    playerToken: string,
    connected: boolean
  ): { lobby: Lobby; player: LobbyPlayer } {
    const { lobby, player } = this.requirePlayer(lobbyId, playerToken);
    player.connected = connected;
    lobby.updatedAt = Date.now();
    return { lobby, player };
  }

  // Any lobby status: chat also works in the lobby and on the results screen. A terminated lobby has revoked
  // tokens, so it stops by itself.
  addChatMessage(lobbyId: string, playerToken: string, rawText: string): ChatMessage {
    const { player, lobby } = this.requirePlayer(lobbyId, playerToken);
    const normalized = normalizeChatText(rawText);
    if (!normalized.ok) {
      throw new LobbyError(
        400,
        normalized.reason === 'empty' ? 'Chat message is empty.' : 'Chat message is too long.'
      );
    }
    const now = Date.now();
    if (player.lastChatAt !== undefined && now - player.lastChatAt < CHAT_INTERVAL_MS) {
      throw new LobbyError(429, 'One chat message a second.');
    }

    player.lastChatAt = now;
    lobby.chatSeq += 1;
    const message: ChatMessage = {
      id: lobby.chatSeq,
      playerId: player.playerId,
      name: player.name,
      text: normalized.text,
      sentAt: now
    };
    lobby.chat.push(message);
    if (lobby.chat.length > CHAT_HISTORY) lobby.chat.splice(0, lobby.chat.length - CHAT_HISTORY);
    return message;
  }

  updateSettings(lobbyId: string, hostToken: string, patch: Partial<LobbySettings>): Lobby {
    const lobby = this.requireHost(lobbyId, hostToken, 'Only host can update lobby settings.');
    if (lobby.status !== 'WAITING') {
      throw new LobbyError(409, 'Cannot update settings after race start.');
    }

    const nextSettings = normalizeSettings(patch, lobby.settings);
    if (lobby.season && !isSeasonFinished(lobby.season)) {
      for (const key of SEASON_FIXED) {
        // by value: `options` is a list
        if (JSON.stringify(nextSettings[key]) !== JSON.stringify(lobby.settings[key])) {
          throw new LobbyError(409, `${key} is fixed while a championship runs.`);
        }
      }
    }
    // The host and the connected guests must fit; absent guests make room, only as many as needed.
    const { humanCars } = nextSettings;
    const excess = lobby.players.length - humanCars;
    const absent = lobby.players.filter(isAbsentGuest).sort((a, b) => b.seatIndex - a.seatIndex);
    if (excess > absent.length) {
      throw new LobbyError(409, 'Cannot set humanCars below current connected/joined players.');
    }

    if (excess > 0) {
      const dropped = new Set(absent.slice(0, excess));
      lobby.players = lobby.players.filter((p) => !dropped.has(p));
      for (const player of lobby.players) {
        if (player.seatIndex < humanCars) continue;
        player.seatIndex = this.findNextHumanSeat(lobby, humanCars);
      }
    }
    lobby.settings = nextSettings;
    lobby.updatedAt = Date.now();
    return lobby;
  }

  // The finished race as data (#169): the action log that replays it, the car names and the track. Only once somebody
  // has crossed the line, so nobody studies the others' moves mid-race. Only for a seated player.
  getRaceRecap(
    lobbyId: string,
    playerToken: string
  ): { log: RaceLog; names: Record<string, string>; trackId: string } {
    const { lobby } = this.requirePlayer(lobbyId, playerToken);
    const race = lobby.race;
    if (!race || race.engine.winnerCarId === null) {
      throw new LobbyError(409, 'The recap is there once the race is finished.');
    }
    return {
      log: race.log,
      names: Object.fromEntries(
        race.engine.cars.map((car) => [
          String(car.carId),
          race.seats[car.carId - 1]?.name ?? `Car ${car.carId}`
        ])
      ),
      trackId: lobby.settings.trackId
    };
  }

  // Only while waiting: the names are copied into the race (the car names) when it starts.
  renamePlayer(lobbyId: string, playerToken: string, name: string): Lobby {
    const { lobby, player } = this.requirePlayer(lobbyId, playerToken);
    if (lobby.status !== 'WAITING') {
      throw new LobbyError(409, 'Names can only change while the lobby is waiting.');
    }
    player.name = name;
    lobby.updatedAt = Date.now();
    return lobby;
  }

  startRace(lobbyId: string, hostToken: string): Lobby {
    const lobby = this.requireHost(lobbyId, hostToken, 'Only host can start race.');
    if (lobby.status !== 'WAITING') {
      throw new LobbyError(409, 'Race already started or finished.');
    }

    lobby.status = 'IN_RACE';
    lobby.race = this.buildInitialRace(lobby);
    lobby.updatedAt = Date.now();
    return lobby;
  }

  // Host-only "play again": a naturally finished lobby goes back to WAITING with its
  // players, tokens and settings intact. A terminated lobby stays dead.
  resetLobby(lobbyId: string, hostToken: string): Lobby {
    const lobby = this.requireHost(lobbyId, hostToken, 'Only host can reset the lobby.');
    // A closed lobby has every token revoked, so it never gets here: only a naturally finished one does.
    if (lobby.status !== 'FINISHED') {
      throw new LobbyError(409, 'Only a finished race can be reset.');
    }

    lobby.status = 'WAITING';
    delete lobby.race;
    delete lobby.terminationReason;
    // the lobby shows the championship's next race (the settings hold the track and laps that were played)
    const nextIndex = lobby.season ? nextRaceIndex(lobby.season) : null;
    const next = lobby.season && nextIndex !== null ? lobby.season.races[nextIndex] : undefined;
    if (next) {
      lobby.settings = { ...lobby.settings, trackId: next.trackId, raceLaps: next.raceLaps };
    }
    lobby.revision += 1;
    lobby.updatedAt = Date.now();
    return lobby;
  }

  // The championship race that just finished goes into the season, in the recap's places (#273). A race of no
  // championship, or one already recorded, changes nothing. Returns the season when it changed, to be kept.
  recordSeasonResult(lobbyId: string, savedRaceId: string | null): Season | undefined {
    const lobby = this.getLobbyOrThrow(lobbyId);
    const { season, race } = lobby;
    const ctx = getRaceContext(lobby.settings.trackId);
    if (!season || !race || race.seasonIndex === undefined || !ctx) return undefined;
    if (race.engine.winnerCarId === null || season.races[race.seasonIndex]?.result) {
      return undefined;
    }
    lobby.season = recordResult(
      season,
      race.seasonIndex,
      finishOrder(ctx, race.engine),
      savedRaceId
    );
    return lobby.season;
  }

  // A championship race that cannot be finished (the host left) counts as a forfeit (#273); returns the season to keep.
  forfeitSeason(lobbyId: string): Season | undefined {
    const lobby = this.getLobbyOrThrow(lobbyId);
    if (!lobby.season) return undefined;
    lobby.season = forfeitUnfinished(lobby.season);
    return lobby.season;
  }

  // The server arms/clears the deadline of the active human seat; it is exposed as turnRemainingMs.
  setTurnDeadline(lobbyId: string, deadlineAt: number | undefined) {
    const race = this.getLobbyOrThrow(lobbyId).race;
    if (!race) return;
    if (deadlineAt === undefined) delete race.turnDeadlineAt;
    else race.turnDeadlineAt = deadlineAt;
  }

  incrementRevision(lobbyId: string): Lobby {
    const lobby = this.getLobbyOrThrow(lobbyId);
    lobby.revision += 1;
    lobby.updatedAt = Date.now();
    return lobby;
  }

  // The seat whose turn it is (carId = seatIndex + 1), or undefined outside a race.
  getActiveRaceSeat(lobbyId: string): (RaceSeatInfo & { isBot: boolean }) | undefined {
    const race = this.getLobbyOrThrow(lobbyId).race;
    if (!race) return undefined;
    const car = getActiveCar(race.engine);
    const seat = race.seats[car.carId - 1];
    return seat ? { ...seat, isBot: car.isBot } : undefined;
  }

  // Validates `action` with the shared race engine and applies it for the active
  // car. A rejected action changes nothing. The caller bumps the revision.
  applyTurnAction(lobbyId: string, action: TurnSubmitAction): ApplyResult {
    const lobby = this.getLobbyOrThrow(lobbyId);
    const race = lobby.race;
    const ctx = getRaceContext(lobby.settings.trackId);
    if (!race || !ctx) {
      throw new LobbyError(409, 'Race state not initialized.');
    }

    // A push's lock-up (#271): the server draws it, never from the public seed, and logs it with the move. Whatever a
    // page sent as `roll` is dropped.
    const played: TurnSubmitAction =
      action.type === 'move'
        ? {
            type: 'move',
            targetCellId: action.targetCellId,
            ...(race.engine.options?.includes('push_limit') ? { roll: randomInt(100) } : {})
          }
        : action;
    const result = applyAction(ctx, race.engine, played);
    if (!result.ok) return result;
    logAction(race.log, played);

    // A grid setup is not a turn: the same car plays on, and the turn timer keeps running.
    if (action.type !== 'setup') race.turnIndex += 1;
    if (race.engine.winnerCarId !== null) {
      lobby.status = 'FINISHED';
      lobby.terminationReason = 'race_finished';
    }
    lobby.updatedAt = Date.now();
    return result;
  }

  // What the shared bot heuristic (or the AFK autopilot) would play for the active car. Changes nothing.
  decideBotTurn(lobbyId: string, policy?: BotPolicy): BotTurnDecision {
    const lobby = this.getLobbyOrThrow(lobbyId);
    const ctx = getRaceContext(lobby.settings.trackId);
    if (!lobby.race || !ctx) {
      throw new LobbyError(409, 'Race state not initialized.');
    }
    return decideBotAction(ctx, lobby.race.engine, policy);
  }

  terminateLobby(lobbyId: string, reason: LobbyTerminationReason): Lobby {
    const lobby = this.getLobbyOrThrow(lobbyId);
    lobby.status = 'FINISHED';
    lobby.terminationReason = reason;
    for (const player of lobby.players) {
      player.tokenRevoked = true;
      player.connected = false;
    }
    lobby.updatedAt = Date.now();
    return lobby;
  }
}
