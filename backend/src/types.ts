import type { RaceOption } from '../../src/game/rules/race_options';
import type {
  RaceAction,
  RaceState as EngineRaceState,
  RejectReason
} from '../../src/game/race/race_engine';
import type { RaceLog } from '../../src/game/race/race_log';
import { BOT_LEVELS, type BotLevel, type Car } from '../../src/game/types/car';
import type { Season } from '../../src/game/season';

/** Allowed values for the per-turn timer setting; 0 means no limit. */
export const TURN_TIMER_CHOICES = [0, 30, 60, 120] as const;
/** Seconds a human seat has per turn before the server auto-plays it; 0 = no limit. */
export type TurnTimerSec = (typeof TURN_TIMER_CHOICES)[number];

type LobbyStatus = 'WAITING' | 'IN_RACE' | 'FINISHED';
/**
 * Why a lobby was destroyed.
 * - `host_disconnected`: the host's grace window expired with no reconnect.
 * - `race_finished`: the race ended and the lobby was reaped.
 */
export type LobbyTerminationReason = 'host_disconnected' | 'race_finished';

/**
 * A car as the server reports it to clients: the engine's `Car` state plus seat ownership.
 * `playerId` is `null` for a bot seat.
 */
export interface RaceSeatInfo {
  seatIndex: number;
  playerId: string | null;
  name: string;
}

/** Full car state sent to clients: engine `Car` fields merged with seat ownership from `RaceSeatInfo`. */
export interface RaceCarState extends Car, RaceSeatInfo {}

/**
 * The race state the server sends to every connected client on each turn.
 * This is the public projection of `ServerRace`; it never includes the full `RaceLog`.
 */
export interface RaceState {
  trackId: string;
  raceLaps: number;
  // Turns applied so far (human and bot).
  turnIndex: number;
  activeSeatIndex: number;
  // Car ids in the order they play this round (the server is the authority: it changes every round, #138).
  turnOrder: number[];
  winnerCarId: number | null;
  // Per-race seed: bot personalities and the grid (src/game/systems/bot_style.ts).
  seed: number;
  // The options on for this race (#267); absent when none is.
  options?: RaceOption[];
  cars: RaceCarState[];
  // Time left for the active human seat (server clock, so no client clock skew); absent without a timer.
  turnRemainingMs?: number;
}

/**
 * Server-side authoritative race: wraps the engine state with seat ownership and the full action log.
 * Never sent to clients directly; `RaceState` is the public projection.
 * `carId = seatIndex + 1`.
 */
export interface ServerRace {
  engine: EngineRaceState;
  // Every accepted action since the grid (#169): rebuilds the race with replayRace. Never sent with the lobby.
  log: RaceLog;
  // Set once the finished race has been handed to the race history (#170), so it is stored once.
  stored?: boolean;
  // The race of the lobby's championship this is (index into its calendar), #273.
  seasonIndex?: number;
  seats: RaceSeatInfo[];
  turnIndex: number;
  // Epoch ms at which the active human seat is auto-played; set by the server while a timer runs.
  turnDeadlineAt?: number;
}

/** Allowed bot difficulty values; re-exported from the engine for backend routes that accept them. */
export const BOT_LEVEL_CHOICES = BOT_LEVELS;
export type { BotLevel };

/**
 * Lobby configuration set by the host before a race starts.
 * The server validates every field; clients may read it at any time via `PublicLobby`.
 *
 * When `season` is `true` the track, lap count and driver roster are fixed by the
 * championship calendar — the host's `trackId`, `raceLaps` and `botLevel` selections
 * are overridden by the season entry for that race (#273).
 */
export interface LobbySettings {
  trackId: string;
  totalCars: number;
  humanCars: number;
  botCars: number;
  raceLaps: number;
  // Seconds a human seat has per turn before it is auto-played; 0 = no limit.
  turnTimerSec: TurnTimerSec;
  // Difficulty of every bot in the race.
  botLevel: BotLevel;
  // A championship of the fixed calendar (#273): the track and laps are the calendar's, and once it runs the cars and the
  // bot level are fixed.
  season: boolean;
  // Options switched on for the race, or for the whole championship; absent when none is (#267).
  options?: RaceOption[];
}

/**
 * Server-side record of one player in a lobby.
 * `playerToken` and `tokenIssuedAt` are secret and never included in `PublicLobbyPlayer`.
 * `tokenRevoked` is set when the player is kicked; they cannot rejoin on the same token.
 */
export interface LobbyPlayer {
  playerId: string;
  name: string;
  connected: boolean;
  seatIndex: number;
  isHost: boolean;
  playerToken: string;
  tokenIssuedAt: number;
  tokenRevoked: boolean;
  // Epoch ms of the player's last chat message (one a second).
  lastChatAt?: number;
}

/**
 * A single chat message stored in the lobby.
 * Only the most recent `CHAT_HISTORY` messages are kept (see `lobby_store.ts`).
 * `id` is a per-lobby monotonic counter; clients use it to deduplicate on reconnect.
 */
export interface ChatMessage {
  // Per-lobby counter.
  id: number;
  playerId: string;
  // The name at send time.
  name: string;
  text: string;
  sentAt: number;
}

/**
 * Full server-side lobby record.  Never sent to clients whole;
 * `PublicLobby` is the client-safe projection (no tokens, no full log, no chat history).
 *
 * `chat` holds the last `CHAT_HISTORY` messages; it is excluded from `PublicLobby`
 * because that payload goes out on every turn and would bloat WebSocket frames.
 */
export interface Lobby {
  lobbyId: string;
  status: LobbyStatus;
  hostPlayerId: string;
  createdAt: number;
  updatedAt: number;
  revision: number;
  terminationReason?: LobbyTerminationReason;
  settings: LobbySettings;
  players: LobbyPlayer[];
  race?: ServerRace;
  // The championship the lobby is playing, once its first race has started (or it was resumed), #273.
  season?: Season;
  // The last CHAT_HISTORY messages. Not part of PublicLobby: that payload goes out on every turn.
  chat: ChatMessage[];
  chatSeq: number;
}

/** Client-visible player fields; strips `playerToken`, `tokenIssuedAt`, `tokenRevoked` and `lastChatAt`. */
export interface PublicLobbyPlayer {
  playerId: string;
  name: string;
  connected: boolean;
  seatIndex: number;
  isHost: boolean;
}

/**
 * The lobby payload sent to every client on each turn (via WebSocket broadcast
 * and the REST `GET /lobby/:id` endpoint).
 *
 * Excludes: player tokens, the full `RaceLog` (use the history API to fetch
 * a completed race), and the chat history (fetched separately to keep frame size down).
 */
export interface PublicLobby {
  lobbyId: string;
  status: LobbyStatus;
  hostPlayerId: string;
  createdAt: number;
  updatedAt: number;
  revision: number;
  terminationReason?: LobbyTerminationReason;
  settings: LobbySettings;
  players: PublicLobbyPlayer[];
  raceState?: RaceState;
  season?: Season;
}

/** The action type clients send to the `POST /lobby/:id/turn` endpoint. Identical to the engine's `RaceAction`. */
export type TurnSubmitAction = RaceAction;

/**
 * Response from `POST /lobby/:id/turn`.
 * On success, `revision` is the new lobby revision after the action was applied.
 * On failure, `error` is one of:
 * - `stale_revision`: the client's revision is behind; re-fetch the lobby and retry.
 * - `lobby_not_in_race`: the lobby is not currently in a race.
 * - `not_active_player`: the submitting player is not the active seat.
 * - `invalid_action`: the engine rejected the action; `reason` has the `RejectReason`.
 */
export type TurnCommandResult =
  | {
      ok: true;
      lobbyId: string;
      playerId: string;
      clientCommandId: string;
      revision: number;
      applied: TurnSubmitAction;
    }
  | {
      ok: false;
      lobbyId: string;
      playerId: string;
      clientCommandId: string;
      revision: number;
      error: 'stale_revision' | 'lobby_not_in_race' | 'not_active_player' | 'invalid_action';
      // Why the race engine refused an `invalid_action`.
      reason?: RejectReason;
    };
