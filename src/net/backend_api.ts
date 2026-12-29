import type { RaceAction, RejectReason } from '../game/race/race_engine';
import type { RaceLog } from '../game/race/race_log';
import { OTHER_RULES_MESSAGE, RULES_ID } from '../game/rules/rules_id';
import type { BotLevel, Car } from '../game/types/car';
import type { Season } from '../game/season';

// What a client submits for its turn; identical to the race engine's action.
export type BackendTurnAction = RaceAction;

// A turn as announced to everyone (the pit setup is not needed to render a log line).
export interface AppliedTurnSummary {
  type: 'move' | 'pit' | 'skip' | 'setup';
  targetCellId?: string;
}

// Who decided a turn: absent for a human, "bot", or the server stepping in for a stuck player.
export type TurnSource = 'bot' | 'timeout' | 'force_skip';

// Seconds a human seat has per turn before the server plays it (0 = no limit).
export type TurnTimerSec = 0 | 30 | 60 | 120;
export type { BotLevel };

// The engine's Car plus who drives it, as the server reports it.
export interface PublicRaceCar extends Car {
  seatIndex: number;
  playerId: string | null;
  name: string;
}

export interface PublicRaceState {
  trackId: string;
  raceLaps: number;
  turnIndex: number;
  activeSeatIndex: number;
  /** Car ids in the order they play this round; a server that predates the field plays the seed's grid order. */
  turnOrder?: number[];
  winnerCarId: number | null;
  /** Per-race seed: decides the bots' personalities and the grid (see docs/bot-system.md). */
  seed: number;
  cars: PublicRaceCar[];
  /** Time left for the active human seat, measured by the server; absent when the lobby has no timer. */
  turnRemainingMs?: number;
}

export interface ChatMessage {
  /** Per-lobby counter. */
  id: number;
  playerId: string;
  /** The author's name when they sent it. */
  name: string;
  text: string;
  sentAt: number;
}

export interface PublicLobby {
  lobbyId: string;
  status: 'WAITING' | 'IN_RACE' | 'FINISHED';
  hostPlayerId: string;
  createdAt: number;
  updatedAt: number;
  revision: number;
  terminationReason?: 'host_disconnected' | 'race_finished';
  settings: {
    trackId: string;
    totalCars: number;
    humanCars: number;
    botCars: number;
    raceLaps: number;
    turnTimerSec: TurnTimerSec;
    botLevel: BotLevel;
    /** A championship lobby (#273): the calendar's tracks and laps, the same cars all season. */
    season: boolean;
  };
  /** The championship's standings so far, once a race of it has started. */
  season?: Season;
  players: Array<{
    playerId: string;
    name: string;
    connected: boolean;
    seatIndex: number;
    isHost: boolean;
  }>;
  raceState?: PublicRaceState;
}

interface CreateLobbyResponse {
  lobby: PublicLobby;
  playerId: string;
  playerToken: string;
}

interface JoinLobbyResponse {
  lobby: PublicLobby;
  playerId: string;
  playerToken: string;
  isReconnect: boolean;
}

interface StartRaceResponse {
  lobby: PublicLobby;
}

/** The finished race as data (#169): the log that replays it, the car names by car id, and the track. */
export interface RaceRecapResponse {
  log: RaceLog;
  names: Record<string, string>;
  trackId: string;
}

/** A race of the public history (#170), without its log. */
export interface RaceSummary {
  id: string;
  /** Epoch ms. */
  finishedAt: number;
  source: 'online' | 'solo';
  trackId: string;
  /** The rules id the race was played under; under any other than ours it has a result only (`replayBlock`). */
  rulesVersion: string;
  laps: number;
  cars: number;
  winnerCarId: number;
}

export interface StoredRaceResponse extends RaceSummary {
  log: RaceLog;
}

interface ReadLobbyResponse {
  lobby: PublicLobby;
  playerId: string;
}

type SubmitTurnResponse =
  | {
      ok: true;
      lobbyId: string;
      playerId: string;
      clientCommandId: string;
      revision: number;
      applied: AppliedTurnSummary;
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

export class BackendApiError extends Error {
  readonly status: number;
  readonly payload: unknown;

  constructor(status: number, payload: unknown) {
    super(`Backend API error ${status}`);
    this.status = status;
    this.payload = payload;
  }
}

/**
 * No answer at all (#356): an ad blocker, a VPN, a lost connection and a restarting server look the same to a page, so the
 * message names no cause for sure.
 */
export class ServerUnreachableError extends Error {
  constructor(options?: ErrorOptions) {
    super(
      "Can't reach the server. An ad blocker, a VPN or your connection may be blocking it. Solo races still work.",
      options
    );
  }
}

function isTurnRejection(payload: unknown): payload is SubmitTurnResponse {
  return (
    typeof payload === 'object' &&
    payload !== null &&
    (payload as { ok?: unknown }).ok === false &&
    typeof (payload as { error?: unknown }).error === 'string'
  );
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '');
}

// The player token and the device token both travel as a bearer token (#194), never in a URL or a body.
function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

const DEVICE_KEY = 'srp:device';

// A sleeping free-plan server needs about a minute for its first response.
const REQUEST_TIMEOUT_MS = 90_000;
// A restarting server comes back within seconds. Under main.ts's WAKE_NOTICE_DELAY_MS, so a blocked server is never
// announced as one that is waking up.
const HEALTH_RETRY_MS = 2500;

export class BackendApiClient {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(baseUrl: string, timeoutMs = REQUEST_TIMEOUT_MS) {
    this.baseUrl = normalizeBaseUrl(baseUrl);
    this.timeoutMs = timeoutMs;
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    headers?: Record<string, string>
  ): Promise<T> {
    const init: { method: string; headers?: Record<string, string>; body?: string } = { method };
    if (body !== undefined) {
      init.headers = { 'Content-Type': 'application/json' };
      init.body = JSON.stringify(body);
    }
    if (headers) init.headers = { ...init.headers, ...headers };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let res: Response;
    let text: string;
    try {
      res = await fetch(`${this.baseUrl}${path}`, { ...init, signal: controller.signal });
      text = await res.text();
    } catch (error) {
      // our own abort is a server that is slow, not one out of reach
      if (controller.signal.aborted) {
        // the browser's own words ("signal is aborted without reason") are no use to a player
        throw new DOMException('The server took too long to answer', 'AbortError');
      }
      throw new ServerUnreachableError({ cause: error });
    } finally {
      clearTimeout(timer);
    }
    let payload: unknown = {};
    if (text.length > 0) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = { raw: text };
      }
    }
    if (!res.ok) {
      throw new BackendApiError(res.status, payload);
    }
    return payload as T;
  }

  // The page draws the race with its own copy of the rules, so it only takes a seat on a server that plays the same ones
  // (#311). Asked before a lobby is made or joined: a server from before the rules id takes the seat without checking.
  // The server checks the `rulesId` it is sent too, and answers the same 426.
  private async requireSameRules(): Promise<void> {
    const { rulesId } = await this.health();
    if (rulesId === RULES_ID) return;
    throw new BackendApiError(426, { error: OTHER_RULES_MESSAGE });
  }

  /** `resumeSeasonId`: a new lobby that carries on the championship stored under that id (#273). */
  async createLobby(
    name: string,
    settings: PublicLobby['settings'],
    resumeSeasonId?: string
  ): Promise<CreateLobbyResponse> {
    await this.requireSameRules();
    return this.request('POST', '/api/v1/lobbies', {
      name,
      rulesId: RULES_ID,
      settings,
      ...(resumeSeasonId ? { resumeSeasonId } : {})
    });
  }

  async joinLobby(lobbyId: string, name: string, playerToken?: string): Promise<JoinLobbyResponse> {
    await this.requireSameRules();
    // A reconnect sends its token, a new player none.
    return this.request(
      'POST',
      `/api/v1/lobbies/${encodeURIComponent(lobbyId)}/join`,
      { name, rulesId: RULES_ID },
      playerToken ? bearer(playerToken) : undefined
    );
  }

  // Only while the lobby is waiting (409 after); the answer is the new lobby state, also broadcast on the socket.
  renamePlayer(lobbyId: string, playerToken: string, name: string): Promise<StartRaceResponse> {
    return this.request(
      'PATCH',
      `/api/v1/lobbies/${encodeURIComponent(lobbyId)}/player`,
      { name },
      bearer(playerToken)
    );
  }

  startRace(lobbyId: string, playerToken: string): Promise<StartRaceResponse> {
    return this.request(
      'POST',
      `/api/v1/lobbies/${encodeURIComponent(lobbyId)}/start`,
      undefined,
      bearer(playerToken)
    );
  }

  // Host only: a finished (not closed) lobby goes back to WAITING.
  resetLobby(lobbyId: string, playerToken: string): Promise<StartRaceResponse> {
    return this.request(
      'POST',
      `/api/v1/lobbies/${encodeURIComponent(lobbyId)}/reset`,
      undefined,
      bearer(playerToken)
    );
  }

  updateSettings(
    lobbyId: string,
    playerToken: string,
    settings: Partial<PublicLobby['settings']>
  ): Promise<StartRaceResponse> {
    return this.request(
      'PATCH',
      `/api/v1/lobbies/${encodeURIComponent(lobbyId)}/settings`,
      { settings },
      bearer(playerToken)
    );
  }

  readLobby(lobbyId: string, playerToken: string): Promise<ReadLobbyResponse> {
    return this.request(
      'GET',
      `/api/v1/lobbies/${encodeURIComponent(lobbyId)}`,
      undefined,
      bearer(playerToken)
    );
  }

  // The finished race as data (#169), for the recap: 409 until somebody has won, 401 for a bad token.
  readRecap(lobbyId: string, playerToken: string): Promise<RaceRecapResponse> {
    return this.request(
      'GET',
      `/api/v1/lobbies/${encodeURIComponent(lobbyId)}/recap`,
      undefined,
      bearer(playerToken)
    );
  }

  // The anonymous device token (#194): minted once and kept in this browser. `fresh` replaces it (the server did not
  // recognise it: a restart without DEVICE_TOKEN_SECRET, or a new secret). Without storage every call mints one.
  private async deviceToken(fresh: boolean): Promise<string> {
    if (!fresh) {
      try {
        const stored = window.localStorage.getItem(DEVICE_KEY);
        if (stored) return stored;
      } catch {
        // storage blocked: mint below
      }
    }
    const { deviceToken } = await this.request<{ deviceToken: string }>('POST', '/api/v1/devices');
    try {
      window.localStorage.setItem(DEVICE_KEY, deviceToken);
    } catch {
      // not kept: the next call mints another
    }
    return deviceToken;
  }

  // A finished solo race into the public history (#170, opt-in). The server replays the log first: 400 when the engine
  // refuses it, 426 when it plays other rules, 200 `duplicate` when it already has it, 503 while its database is down, 401 when it does not know the
  // device token (we get a new one and try once more).
  async uploadRace(trackId: string, log: RaceLog): Promise<{ id: string; duplicate: boolean }> {
    const send = async (fresh: boolean) =>
      this.request<{ id: string; duplicate: boolean }>(
        'POST',
        '/api/v1/races',
        { trackId, log },
        bearer(await this.deviceToken(fresh))
      );
    try {
      return await send(false);
    } catch (error) {
      if (error instanceof BackendApiError && error.status === 401) return send(true);
      throw error;
    }
  }

  // The public history, newest first.
  listRaces(limit = 20): Promise<{ races: RaceSummary[] }> {
    return this.request('GET', `/api/v1/races?limit=${limit}`);
  }

  readRace(id: string): Promise<StoredRaceResponse> {
    return this.request('GET', `/api/v1/races/${encodeURIComponent(id)}`);
  }

  // Host only: the server plays one autopilot turn for the stuck human seat.
  forceSkip(lobbyId: string, playerToken: string, revision?: number): Promise<StartRaceResponse> {
    return this.request(
      'POST',
      `/api/v1/lobbies/${encodeURIComponent(lobbyId)}/force-skip`,
      revision !== undefined ? { revision } : undefined,
      bearer(playerToken)
    );
  }

  // The server applies the same rule as `normalizeChatText`; a 400 says the text was refused, a 429 to wait a second.
  sendChat(lobbyId: string, playerToken: string, text: string): Promise<{ message: ChatMessage }> {
    return this.request(
      'POST',
      `/api/v1/lobbies/${encodeURIComponent(lobbyId)}/chat`,
      { text },
      bearer(playerToken)
    );
  }

  // Cheap request that wakes a sleeping server; `sha` is the commit it runs and `rulesId` the rules it plays (both
  // absent on an older server). A server out of reach is asked once more: it may only be restarting (#356).
  // Not `/health`: EasyPrivacy, a default list of uBlock Origin, blocks `||onrender.com/health`.
  async health(): Promise<{ ok: boolean; lobbies?: number; sha?: string; rulesId?: string }> {
    const get = (path: string) =>
      this.request<{ ok: boolean; lobbies?: number; sha?: string; rulesId?: string }>('GET', path);
    const ask = async () => {
      try {
        return await get('/api/v1/server');
      } catch (error) {
        if (!(error instanceof BackendApiError && error.status === 404)) throw error;
        // shortcut: for a server older than the page (a preview, or the page deployed first); it can go once the live
        // server has `/api/v1/server`.
        return get('/health');
      }
    };
    try {
      return await ask();
    } catch (error) {
      if (!(error instanceof ServerUnreachableError)) throw error;
      await new Promise((resolve) => setTimeout(resolve, HEALTH_RETRY_MS));
      return ask();
    }
  }

  // A refused turn is a 409 whose body says why; hand that back instead of throwing.
  async submitTurn(
    lobbyId: string,
    playerToken: string,
    revision: number,
    clientCommandId: string,
    action: BackendTurnAction
  ): Promise<SubmitTurnResponse> {
    try {
      return await this.request<SubmitTurnResponse>(
        'POST',
        `/api/v1/lobbies/${encodeURIComponent(lobbyId)}/turns`,
        { revision, clientCommandId, action },
        bearer(playerToken)
      );
    } catch (error) {
      if (
        error instanceof BackendApiError &&
        error.status === 409 &&
        isTurnRejection(error.payload)
      ) {
        return error.payload;
      }
      throw error;
    }
  }
}

export function resolveBackendBaseUrl(): string {
  const configured = import.meta.env.VITE_BACKEND_API_BASE_URL?.trim();
  return configured && configured.length > 0 ? configured : 'http://localhost:3001';
}

export function resolveBackendWsBaseUrl(apiBaseUrl: string): string {
  const configured = import.meta.env.VITE_BACKEND_WS_BASE_URL?.trim();
  if (configured && configured.length > 0) {
    return normalizeBaseUrl(configured);
  }
  const parsed = new URL(apiBaseUrl);
  parsed.protocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
  return normalizeBaseUrl(parsed.toString());
}
